import { createRoot } from 'react-dom/client';
import '@sumi/reader/reader.css';
import './styles.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<App />);
