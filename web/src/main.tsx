import '@fontsource-variable/sofia-sans';
import '@fontsource-variable/sofia-sans-semi-condensed';
import 'maplibre-gl/dist/maplibre-gl.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { watchInstall } from './phone/install';
import { startWorker } from './phone/register';
import { forget } from './storage';
import './styles.css';

forget('truck-dispatch-desk-'); // where windows were, before version 0.5.0
watchInstall();
startWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
