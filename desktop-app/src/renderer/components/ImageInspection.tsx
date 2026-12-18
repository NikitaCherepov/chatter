import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { resolveAuthenticatedAssetUrl, type ImageView, type ToolCall } from '../lib/api';
import { AnimatedDetails } from './AnimatedDisclosure';
import { Icon } from './Icon';
import { Loader } from './Loader';
import s from './ImageInspection.module.scss';

const isAsset = (path: string) => /^\/api\/v1\/images\/[\w-]+\.\w+$/.test(path);
const available = (view: ImageView) => isAsset(view.url) && view.width > 0 && view.height > 0
  && (!view.expires_at || view.expires_at * 1000 > Date.now());

// In the separate activity pane each action is already individually selectable.
export function ImageInspection({ call }: { call: ToolCall }) {
  if (call.name !== 'describe_image' || !call.image_views?.length) return null;
  return <div className={s.views}>
    {call.image_views.map((view, index) => available(view)
      ? <Inspection key={view.url + index} view={view} lazy /> : null)}
  </div>;
}

export function ImageInspectionRow({ calls, active, details }: {
  calls: ToolCall[]; active: boolean; details: (call: ToolCall) => ReactNode;
}) {
  const { t } = useTranslation();
  const [manual, setManual] = useState<boolean>();
  const [selected, setSelected] = useState<number>();
  const [failedThumb, setFailedThumb] = useState<string>();
  const open = manual ?? active;
  const pages = calls.flatMap(call => (call.image_views ?? []).map(view => ({ call, view })));
  const last = pages.length - 1;
  const index = Math.min(selected ?? last, last);
  const { view, call } = pages[index];
  // The row already groups adjacent calls for one source. Only combine crops from one model turn.
  const regions = calls.length > 1 ? pages.flatMap(({ view: item }) =>
    item.crop && item.step === view.step && item.width === view.width && item.height === view.height
      ? [item.crop] : []) : [];
  const running = calls.some(item => item.running);
  const thumb = !open && available(view) && failedThumb !== view.url;
  const select = (page: number) => {
    setSelected(page);
    setManual(true);
  };
  return <AnimatedDetails lazy className={s.action} open={open} onOpenChange={setManual} summary={<>
    {thumb ? <img alt="" className={s.thumb} loading="lazy" onError={() => setFailedThumb(view.url)}
      src={resolveAuthenticatedAssetUrl(view.url, { width: 80, firstFrame: true })} /> : <Icon name="image" size={16} />}
    <span className={s.label}>{t('toolActivity.names.describe_image')}</span>
    {!open && pages.length > 1 && <span>× {pages.length}</span>}
    {running ? <Loader size={14} /> : <Icon name="check" size={15} />}
    <Icon name="next" size={14} className={s.chevron} />
  </>}>
    <Inspection view={view} regions={regions} browsing={selected !== undefined} />
    <div className={s.footer}>
      <div className={s.controls}>
        {pages.length > 1 && <>
          <button type="button" disabled={!index} aria-label={t('common.back')} onClick={() => select(index - 1)}><Icon name="back" size={16} /></button>
          <span aria-live="polite">{t('workLog.imageView', { index: index + 1, count: pages.length })}</span>
          <button type="button" disabled={index === last} aria-label={t('tools.browser.forward')} onClick={() => select(index + 1)}><Icon name="next" size={16} /></button>
        </>}
      </div>
      <AnimatedDetails lazy className={s.details} summary={<span title={t('commandOutput.details')}>
        <Icon name="info" size={14} /><span>{t('commandOutput.details')}</span>
      </span>}>
        {details(call)}
      </AnimatedDetails>
    </div>
  </AnimatedDetails>;
}

function viewKey({ url, crop, detail_url }: ImageView) {
  return [url, crop?.x, crop?.y, crop?.width, crop?.height, detail_url].join(':');
}

function Inspection({ view: next, regions = [], browsing, lazy }: {
  view: ImageView; regions?: NonNullable<ImageView['crop']>[]; browsing?: boolean; lazy?: boolean;
}) {
  const reduced = useReducedMotion();
  const [view, setView] = useState(next);
  const [phase, setPhase] = useState<'frame' | 'detail' | 'overview'>('frame');
  const changing = viewKey(next) !== viewKey(view);
  // Let the previous detail return to its own frame before moving to the next one.
  useEffect(() => {
    if (!changing) return;
    const show = () => { setPhase('frame'); setView(next); };
    if (phase !== 'detail' || reduced) return show();
    const timer = window.setTimeout(show, 410);
    return () => window.clearTimeout(timer);
  }, [changing, phase, next, reduced]);
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState('');
  const [failed, setFailed] = useState('');
  const [detailFailed, setDetailFailed] = useState('');
  const { width, height, crop, detail_url } = view;
  const detail = detail_url && detail_url !== detailFailed && isAsset(detail_url)
    && (!view.detail_expires_at || view.detail_expires_at * 1000 > Date.now())
    ? resolveAuthenticatedAssetUrl(detail_url) : undefined;
  const ratio = Math.max(1.15, Math.min(2.2, width / height));
  const rect = crop ?? { x: 0, y: 0, width, height };
  const fit = Math.min(ratio / width, 1 / height);
  const zoom = Math.min(ratio / rect.width, 1 / rect.height);
  const src = available(view) ? resolveAuthenticatedAssetUrl(view.url, { firstFrame: true,
    width: crop && !detail ? Math.min(1920, Math.ceil(Math.max(width, height) * zoom * 380)) : 720 }) : '';

  // Keep the original in place while the frame moves, then magnify the selected region.
  const multiple = regions.length > 1 && (!browsing || phase === 'overview');
  const visible = !!src && loaded === src;
  const ready = visible && !!crop;
  useEffect(() => {
    if (!ready || changing || multiple || phase !== 'frame') return;
    if (reduced) return setPhase('detail');
    const timer = window.setTimeout(() => setPhase('detail'), 680);
    return () => window.clearTimeout(timer);
  }, [ready, changing, multiple, phase, view, reduced]);
  if (!src || failed === src) return <div className={s.unavailable}>{t('messageImages.loadFailed')}</div>;
  const zoomed = ready && phase === 'detail' && !changing;
  const frames = multiple ? regions : crop ? [crop] : [];
  const title = crop ? t(zoomed ? 'diagram.zoomOut' : 'diagram.zoomIn') : t('toolActivity.names.describe_image');
  const style = {
    aspectRatio: ratio,
    '--from': `translate(${(rect.x + rect.width / 2 - width / 2) * fit / ratio * 100}%, ${(rect.y + rect.height / 2 - height / 2) * fit * 100}%) scale(${fit / zoom})`,
  } as CSSProperties;
  return <button type="button" className={s.view} data-image-inspection="" data-loaded={loaded === src}
    data-overview={!zoomed} title={title} aria-label={title} disabled={!ready || changing}
    onClick={() => setPhase(zoomed ? 'overview' : 'detail')}>
    <span className={s.stage} style={style}>
      <img className={s.original} src={src} alt="" draggable={false} loading={lazy ? 'lazy' : 'eager'}
        onLoad={() => setLoaded(src)} onError={() => setFailed(src)} />
      {visible && frames.map((area, i) => <span key={i} className={s.target} data-batch={multiple || undefined} style={{
        left: (0.5 + (area.x - width / 2) * fit / ratio) * 100 + '%',
        top: (0.5 + (area.y - height / 2) * fit) * 100 + '%',
        width: area.width * fit / ratio * 100 + '%', height: area.height * fit * 100 + '%',
      }} />)}
      {ready && <span className={s.focus}>
        <span className={s.region} style={{ width: crop.width * zoom / ratio * 100 + '%', height: crop.height * zoom * 100 + '%' }}>
          <img alt="" draggable={false} src={detail || src} onError={() => detail_url && setDetailFailed(detail_url)} style={detail ? undefined : {
            width: width / crop.width * 100 + '%', height: height / crop.height * 100 + '%',
            left: -crop.x / crop.width * 100 + '%', top: -crop.y / crop.height * 100 + '%',
          }} />
        </span>
      </span>}
    </span>
  </button>;
}
