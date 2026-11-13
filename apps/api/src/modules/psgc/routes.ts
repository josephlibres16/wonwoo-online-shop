import { Router } from 'express';
import { psgcCitiesQuerySchema, psgcListSchema, psgcProvincesSchema } from '@wonwoo/shared';
import { parseRequest } from '../../lib/parseRequest.js';
import { listBarangays, listCities, listProvinces, listRegions } from '../../lib/psgc/index.js';
import { HttpError } from '../../middleware/errorHandler.js';

// Address dropdowns (PSGC). The data only changes when the dataset is regenerated, so it is cached
// for a day at the CDN and in the browser.
export const psgcRouter = Router();

psgcRouter.use('/psgc', (_req, res, next) => {
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
  next();
});

const notFound = () => new HttpError(404, 'not_found', 'Unknown area code');

psgcRouter.get('/psgc/regions', (_req, res) => {
  res.json(psgcListSchema.parse({ items: listRegions() }));
});

psgcRouter.get('/psgc/regions/:code/provinces', (req, res) => {
  const result = listProvinces(req.params.code);
  if (!result) throw notFound();
  res.json(psgcProvincesSchema.parse(result));
});

psgcRouter.get('/psgc/regions/:code/cities', (req, res) => {
  const { province } = parseRequest(psgcCitiesQuerySchema, req.query);
  const items = listCities(req.params.code, province);
  if (!items) throw notFound();
  res.json(psgcListSchema.parse({ items }));
});

psgcRouter.get('/psgc/cities/:code/barangays', (req, res) => {
  const items = listBarangays(req.params.code);
  if (!items) throw notFound();
  res.json(psgcListSchema.parse({ items }));
});
