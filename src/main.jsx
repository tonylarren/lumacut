import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { useStore } from './lib/store.js';
import './styles.css';

window.__lumacutStore = useStore; // handy for debugging & automated UI tests
createRoot(document.getElementById('root')).render(<App />);
