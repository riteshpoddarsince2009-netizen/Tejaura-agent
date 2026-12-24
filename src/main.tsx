import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerServiceWorker } from './pwa/register-service-worker.ts';
import { startOfflineReplay } from './pwa/offline-client.ts';

createRoot(document.getElementById('root')!).render(<App />);

registerServiceWorker();
startOfflineReplay();
