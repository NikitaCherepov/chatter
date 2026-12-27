import express from 'express';
import { deleteTheme, downloadTheme, listThemes, setPublication, themeLimits, themeVersions, uploadTheme } from './theme-library.js';

export function registerThemeLibraryRoutes(app: ReturnType<typeof express>, accountId: (req: any) => number) {
  const base = '/api/v1/themes';
  const route = (handler: (user: number, req: any, res: any) => unknown) => async (req: any, res: any) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      await handler(accountId(req), req, res);
    } catch (error: any) {
      const status = new Map([
        ['theme_oversize', 413], ['theme_invalid', 400], ['theme_quota', 409],
        ['theme_author_required', 400], ['theme_missing', 404], ['theme_changed', 409],
      ]).get(error?.message);
      if (!status) console.error('[theme-library]', error);
      res.status(status ?? 500).json({ error: status ? error.message : 'request_failed' });
    }
  };
  app.get(base, route((user, req, res) => {
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error('theme_invalid');
    const kind = req.query.kind;
    if (kind !== undefined && kind !== 'shell' && kind !== 'appearance' && kind !== 'widget' && kind !== 'wallpaper')
      throw Error('theme_invalid');
    res.json(listThemes(user, req.query.scope === 'catalog', offset, kind));
  }));
  app.get(base + '/versions', route((user, req, res) => {
    res.json(themeVersions(user, typeof req.query.ids === 'string' ? req.query.ids.split(',') : []));
  }));
  app.get(base + '/limits', route((_user, _req, res) => res.json(themeLimits)));
  app.get(base + '/:version', route((user, req, res) => {
    const data = downloadTheme(user, req.params.version);
    res.type('application/zip').attachment('theme.zip').send(data);
  }));
  const upload = (req: any, res: any, next: any) => {
    const limit = Math.min(themeLimits.archive, themeLimits.bytes);
    express.raw({ type: 'application/zip', limit, inflate: false })(req, res, (error: any) => {
      if (!error) return next();
      const large = error.type === 'entity.too.large';
      if (large && limit < themeLimits.archive) return res.status(409).json({ error: 'theme_quota' });
      res.status(large ? 413 : 400).json({ error: large ? 'theme_oversize' : 'theme_invalid' });
    });
  };
  // Distinct upload paths prevent older servers from treating other projects as themes.
  for (const [prefix, kind] of [[base, 'theme'], [base + '/widgets', 'widget'], [base + '/wallpapers', 'wallpaper']] as const) {
    const save = route(async (user, req, res) => res.json(
      await uploadTheme(user, req.body, req.params.version, req.params.publication, kind),
    ));
    app.post(prefix, upload, save);
    app.put(prefix + '/:version', upload, save);
    app.put(prefix + '/:version/publication/:publication', upload, save);
  }
  app.patch(base + '/:version', route((user, req, res) => {
    if (typeof req.body?.publish !== 'boolean') throw Error('theme_invalid');
    setPublication.immediate(user, req.params.version, req.body.publish);
    res.json({ ok: true });
  }));
  app.delete(base + '/:version', route((user, req, res) => {
    deleteTheme(user, req.params.version);
    res.json({ ok: true });
  }));
}
