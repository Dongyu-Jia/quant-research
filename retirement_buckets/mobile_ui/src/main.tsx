import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import IsoCapitalAtlasPage from './IsoCapitalAtlasPage'
import './index.css'

const isAtlasRoute =
  typeof window !== 'undefined' &&
  (window.location.pathname.includes('/atlas') ||
    new URLSearchParams(window.location.search).get('page') === 'atlas')

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isAtlasRoute ? <IsoCapitalAtlasPage /> : <App />}
  </React.StrictMode>
)
