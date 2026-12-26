import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import VideoTest from './VideoTest.tsx'
import MoveNetTest from './MoveNetTest.tsx'

// follow the address after the # so links switch pages without a reload
function Root() {
  const [hash, setHash] = useState(location.hash)

  useEffect(() => {
    const onChange = () => setHash(location.hash)
    addEventListener('hashchange', onChange)
    return () => removeEventListener('hashchange', onChange)
  }, [])

  return hash === '#movenet' ? <MoveNetTest /> : hash === '#video' ? <VideoTest /> : <App />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)