import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync, statSync, copyFileSync, readFileSync, writeFileSync, cpSync, existsSync, mkdirSync } from 'node:fs';
import { defineConfig } from 'vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel'
import dts from 'vite-plugin-dts';
import tailwindcss from '@tailwindcss/vite';
import path from "path"
 
const __dirname = dirname(fileURLToPath(import.meta.url));
// Every src/components/<name>/index.tsx becomes its own entry so consumers
// can import a single component: @prudential/evolution-next/components/<name>
function getComponentEntries(dir: string): Record<string, string> {
  const entries: Record<string, string> = {};
  for (const item of readdirSync(dir)) {
    const indexFile = resolve(dir, item, 'index.tsx');
    try {
      if (statSync(indexFile).isFile()) entries[`components/${item}/index`] = indexFile;
    } catch {
      // no index.tsx, skip
    }
  }
  return entries;
}
 
// Peer deps and their subpaths (react/jsx-runtime, next/link, ...) stay external.
const external = [/^react($|\/)/, /^react-dom($|\/)/, /^next($|\/)/, /^@prudential\/web-global-utils($|\/)/];
 
export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    dts({
      tsconfigPath: './tsconfig.json',
      include: ['src', 'types/**/*.d.ts'],
      exclude: ['src/**/*.test.*', 'src/**/*.stories.*'],
    }),
    {
      name: 'copy-package-json',
      closeBundle() {
        const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf-8'));
        
        // Remove "dist/" prefix from exports paths for published package
        if (pkg.exports) {
          for (const key of Object.keys(pkg.exports)) {
            const exp = pkg.exports[key];
            if (typeof exp === 'object' && exp !== null) {
              if (exp.import && typeof exp.import === 'string') {
                exp.import = exp.import.replace('./dist/', './');
              }
              if (exp.types && typeof exp.types === 'string') {
                exp.types = exp.types.replace('./dist/', './');
              }
            }
          }
        }
        
        // Add CSS sideEffects so bundlers don't tree-shake CSS imports
        pkg.sideEffects = ['**/*.css', '**/*.scss'];
        
        // Also fix files array if it references dist
        if (pkg.files) {
          pkg.files = pkg.files.map((f: string) => f.replace('dist/', ''));
        }
        
        writeFileSync(resolve(__dirname, 'dist/package.json'), JSON.stringify(pkg, null, 2));
      },
    },
    {
      name: 'add-css-exports',
      closeBundle() {
        const distDir = resolve(__dirname, 'dist');
        const pkgPath = resolve(distDir, 'package.json');
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
        
        if (!pkg.exports) pkg.exports = {};
        
        // Scan dist/components for CSS files and add exports
        const componentsDir = resolve(distDir, 'components');
        if (existsSync(componentsDir)) {
          for (const component of readdirSync(componentsDir)) {
            const componentDir = resolve(componentsDir, component);
            if (statSync(componentDir).isDirectory()) {
              // Check for .module.css files
              for (const file of readdirSync(componentDir)) {
                if (file.endsWith('.module.css')) {
                  const exportPath = `./components/${component}/${file}`;
                  const exportKey = `./components/${component}/${file.replace('.module.css', '.module.css')}`;
                  pkg.exports[exportKey] = {
                    import: exportPath,
                    types: exportPath.replace('.css', '.css.d.ts'),
                  };
                }
              }
            }
          }
        }
        
        writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));
      },
    },
    {
      name: 'inline-css',
      async closeBundle() {
        const distDir = resolve(__dirname, 'dist');
        const componentsDir = resolve(distDir, 'components');
        
        if (!existsSync(componentsDir)) return;
        
        for (const component of readdirSync(componentsDir)) {
          const componentDir = resolve(componentsDir, component);
          if (!statSync(componentDir).isDirectory()) continue;
          
          // Find the main JS file (e.g., EvoButton.js)
          const jsFiles = readdirSync(componentDir).filter(f => f.endsWith('.js') && !f.endsWith('.map') && !f.includes('.module.'));
          const cssFiles = readdirSync(componentDir).filter(f => f.endsWith('.module.css'));
          
          for (const jsFile of jsFiles) {
            const jsPath = resolve(componentDir, jsFile);
            let jsContent = readFileSync(jsPath, 'utf-8');
            
            // Inline each CSS file
            for (const cssFile of cssFiles) {
              const cssPath = resolve(componentDir, cssFile);
              const cssContent = readFileSync(cssPath, 'utf-8');
              
              // Escape CSS for JS string
              const escapedCss = cssContent
                .replace(/\\/g, '\\\\')
                .replace(/`/g, '\\`')
                .replace(/\$/g, '\\$')
                .replace(/\n/g, '\\n')
                .replace(/\r/g, '');
              
              // Add CSS injection code at the top of the file
              const injectionCode = `
// Auto-inject CSS for ${cssFile}
if (typeof document !== 'undefined') {
  const styleId = 'evo-css-${component}-${cssFile.replace('.module.css', '')}';
  if (!document.getElementById(styleId)) {
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = \`${escapedCss}\`;
    document.head.appendChild(style);
  }
}
`;
              // Insert after imports but before the component code
              const importEndIndex = jsContent.lastIndexOf('import ');
              if (importEndIndex !== -1) {
                const nextNewline = jsContent.indexOf('\n', importEndIndex);
                if (nextNewline !== -1) {
                  jsContent = jsContent.slice(0, nextNewline + 1) + injectionCode + jsContent.slice(nextNewline + 1);
                }
              }
            }
            
            writeFileSync(jsPath, jsContent);
          }
        }
      },
    },
    {
      name: 'copy-source-files',
      closeBundle() {
        const srcDir = resolve(__dirname, 'src');
        const distDir = resolve(__dirname, 'dist');
        
        function copyRecursive(src: string, dest: string) {
          if (!existsSync(src)) return;
          
          const stat = statSync(src);
          if (stat.isDirectory()) {
            if (!existsSync(dest)) mkdirSync(dest, { recursive: true });
            for (const item of readdirSync(src)) {
              copyRecursive(resolve(src, item), resolve(dest, item));
            }
          } else {
            // Copy source files (.tsx, .ts, .scss, .css, etc.) but not compiled outputs
            const ext = src.split('.').pop();
            if (['tsx', 'ts', 'scss', 'sass', 'css', 'json'].includes(ext || '')) {
              copyFileSync(src, dest);
            }
          }
        }
        
        copyRecursive(srcDir, distDir);
      },
    },
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  css: {
    modules: {
      generateScopedName: 'evo_[local]_[hash:base64:5]',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    cssCodeSplit: true,
    lib: {
      entry: {
        index: resolve(__dirname, 'src/index.tsx'),
        ...getComponentEntries(resolve(__dirname, 'src/components')),
      },
      formats: ['es'],
    },
    rollupOptions: {
      external,
      output: {
        preserveModules: true,
        preserveModulesRoot: 'src',
        entryFileNames: '[name].js',
        assetFileNames: '[name][extname]',
      },
    },
  },
});