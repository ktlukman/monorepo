import React from 'react'
import Buttoncss from './EvoButton.module.scss';
import { Button } from '@/plugins/ui/button'
const EvoButton = () => {
  return (
    <>
    <div className={Buttoncss.button}>EvoButton</div>
    <div className="flex min-h-svh flex-col items-center justify-center">
      <Button>Click me</Button>
    </div>
    </>
  )
}

export default EvoButton