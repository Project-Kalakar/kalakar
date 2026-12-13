import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import { createRoot } from 'react-dom/client';
import { App } from './app.js';
import './fonts.css';
import './hub-tokens.css';
import './hub.css';
import { applyTheme } from './kh.js';

applyTheme();
const root = document.getElementById('root');
if (root === null) throw new Error('Missing root');
createRoot(root).render(<App />);
