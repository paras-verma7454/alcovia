import { tools } from './tools/index.js';
import { resolveCaller } from './identity.js';
import { ToolError, invalid } from './errors.js';
import { validateArgs } from './validate.js';
import * as store from './store.js';

export function registerRoutes(app) {
  app.post('/tools/:name', (req, res) => {
    const tool = tools.get(req.params.name);
    if (!tool) {
      return res.status(404).json({
        ok: false,
        error: { code: 'not_found', message: `Unknown tool "${req.params.name}". Use GET /tools to list available tools.` },
      });
    }
    try {
      const body = req.body;
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        throw invalid('Request body must be a JSON object.');
      }
      const { caller_id: callerId, role } = body;
      // validateArgs is the single argument contract: it normalizes strings
      // (trim) and enforces types, required keys, enums and length limits.
      const args = validateArgs(tool, body.args === undefined ? {} : body.args);

      // Identity validation lives in resolveCaller so there is one rule set.
      const db = store.getDb();
      const caller = resolveCaller(db, callerId, role);
      const data = tool.handler(args, { caller, db, nowMs: store.getNowMs() });
      return res.json({ ok: true, data });
    } catch (err) {
      if (err instanceof ToolError) {
        return res.json({ ok: false, error: { code: err.code, message: err.message } });
      }
      throw err;
    }
  });

  app.get('/tools', (req, res) => {
    res.json({
      ok: true,
      data: {
        tools: [...tools.values()].map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.input_schema,
        })),
      },
    });
  });

  app.post('/reset', (req, res) => {
    store.reset();
    res.json({ ok: true, data: { reset: true } });
  });
}
