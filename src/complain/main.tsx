import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import '../contribute/contribute.css';
import ComplaintForm from './ComplaintForm';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <div className="contribute-page">
      <header className="app-header"><h1><a href="/">Her Atlas</a></h1></header>
      <main><ComplaintForm /></main>
    </div>
  </StrictMode>,
);
