import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { IconScope } from './ui/icons';
// Allo, the app's typeface: the variable font with its roundness axis, which the --ui-rond tokens use.
import './fonts/allo/allo.css';
import './styles/tokens.css';
import './styles/shell.css';
import './styles/surface.css';
import './styles/controls.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element in index.html.');

createRoot(root).render(
  <StrictMode>
    <IconScope>
      <App />
    </IconScope>
  </StrictMode>,
);
