import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import './contribute.css'
import ContributeApp from './ContributeApp'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ContributeApp />
  </StrictMode>,
)
