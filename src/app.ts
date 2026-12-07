import express, { type NextFunction, type Request, type Response } from 'express';
import { config } from './config';
import { ApiError, badRequest, unauthorized } from './lib/errors';
import { parseSearchParams } from './engines/arxiv/params';
import { runArxivSearch } from './engines/arxiv';

export const SUPPORTED_ENGINES = ['arxiv'] as const;

export function createApp() {
  const app = express();
  app.set('trust proxy', true); // honour x-forwarded-proto behind Render/Fly
  app.disable('x-powered-by');

  // --- optional api_key gate (mirrors SearchAPI.io) ---
  app.use('/api', (req, _res, next) => {
    if (!config.demoApiKey) return next();
    const bearer = req.get('authorization')?.replace(/^Bearer\s+/i, '');
    const provided = (req.query.api_key as string | undefined) ?? bearer;
    if (provided !== config.demoApiKey) {
      return next(unauthorized('Missing or invalid api_key.'));
    }
    next();
  });

  // --- landing / self-describing root ---
  app.get('/', (req, res) => {
    const base = `${req.protocol}://${req.get('host')}`;
    res.json({
      name: 'arxiv-search-api',
      description:
        'Real-time arXiv search, returned as structured JSON in the SearchAPI.io engine contract.',
      status: 'ok',
      engines: SUPPORTED_ENGINES,
      endpoint: '/api/v1/search',
      example: `${base}/api/v1/search?engine=arxiv&q=retrieval+augmented+generation`,
      docs: 'https://github.com/UncleLeggs/arxiv-search-api#readme',
      source: 'arXiv.org Atom API — https://info.arxiv.org/help/api',
    });
  });

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));

  // --- the search endpoint ---
  app.get('/api/v1/search', async (req, res, next) => {
    try {
      const engine = req.query.engine;
      if (engine !== 'arxiv') {
        throw badRequest(
          `Unsupported or missing engine. This service supports: ${SUPPORTED_ENGINES.join(', ')}.`,
        );
      }
      const params = parseSearchParams(req.query);
      const requestUrl = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
      const result = await runArxivSearch(params, { requestUrl });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // --- 404 ---
  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found. Try GET /api/v1/search?engine=arxiv&q=...' });
  });

  // --- error handler: always JSON { error } ---
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ApiError) {
      return res.status(err.status).json({ error: err.message });
    }
    // eslint-disable-next-line no-console
    console.error('Unhandled error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
