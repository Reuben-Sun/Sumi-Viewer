import { createRoot } from 'react-dom/client';
import '@sumi/reader/reader.css';
import './styles.css';
import { App } from './App';
import { initialTheme } from './theme';

// 渲染前先把主题落到 :root，避免启动瞬间闪一下默认深色
initialTheme();

createRoot(document.getElementById('root')!).render(<App />);
