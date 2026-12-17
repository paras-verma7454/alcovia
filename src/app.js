import express from 'express';
import { registerRoutes } from './routes.js';
import { createStore } from './store.js';

/**
 * Build the Express app. Exported as a factory so tests can run it in-process;
 * passing a store gives each app isolated state, counters and action log.
 */
export function createApp({ store = createStore() } = {}) {
  store.load();
  const app = express();
  app.use(express.json());
  registerRoutes(app, store);

  // Four-arity signature is what marks this as Express error middleware;
  // `_next` is required by the contract even though it is unused here.
  app.use((err, req, res, _next) => {
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({
        ok: false,
        error: { code: 'invalid_request', message: 'Request body is not valid JSON.' },
      });
    }
    console.error(err);
    return res.status(500).json({
      ok: false,
      error: { code: 'invalid_request', message: 'Unexpected server error.' },
    });
  });

  // Unknown route still answers with the same envelope.
  app.use((req, res) => {
    res.status(404).json({
      ok: false,
      error: { code: 'not_found', message: `Unknown route ${req.method} ${req.path}.` },
    });
  });

  return app;
}
