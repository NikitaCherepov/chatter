import { useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { resolveAuthenticatedAssetUrl, type ImageView, type ToolCall } from '../lib/api';
import s from './ImageInspection.module.scss';

const isAsset = (path: string) => /^\/api\/v1\/images\/[\w-]+\.\w+$/.test(path);

export function ImageInspection({ call }: { call: ToolCall }) {
  if (call.name !== 'describe_image' || !call.image_views?.length) return null;
  return <div className={s.views}>
    {call.image_views.map((view, index) => isAsset(view.url) && (!view.expires_at || view.expires_at * 1000 > Date.now())
      ? <Inspection key={view.url + index} view={view} /> : null)}
  </div>;
}

function Inspection({ view }: { view: ImageView }) {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState(false);
  const [detailFailed, setDetailFailed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [overview, setOverview] = useState(false);
  const { width, height, crop, detail_url } = view;
  if (failed || !width || !height) return null;

  // Fit both rectangles into the same viewport, preserving letterboxing in either direction.
  const ratio = Math.max(1.15, Math.min(2.2, width / height));
  const rect = crop ?? { x: 0, y: 0, width, height };
  const fit = Math.min(ratio / width, 1 / height);
  const zoom = Math.min(ratio / rect.width, 1 / rect.height);
  const detail = detail_url && !detailFailed && isAsset(detail_url)
    && (!view.detail_expires_at || view.detail_expires_at * 1000 > Date.now())
    ? resolveAuthenticatedAssetUrl(detail_url) : undefined;
  const src = resolveAuthenticatedAssetUrl(view.url, { firstFrame: true,
    width: crop && !detail ? Math.min(1920, Math.ceil(Math.max(width, height) * zoom * 380)) : 720 });
  const style = {
    aspectRatio: ratio,
    '--from': `translate(${(rect.x + rect.width / 2 - width / 2) * fit / ratio * 100}%, ${(rect.y + rect.height / 2 - height / 2) * fit * 100}%) scale(${fit / zoom})`,
  } as CSSProperties;
  const title = crop ? t(overview ? 'diagram.zoomIn' : 'diagram.zoomOut') : t('toolActivity.names.describe_image');
  return <button type="button" className={s.view} data-image-inspection="" data-loaded={loaded}
    data-overview={overview} title={title} aria-label={title} disabled={!crop} onClick={() => setOverview(!overview)}>
    <span className={s.stage} style={style}>
      <img className={s.original} src={src} alt="" draggable={false} loading="lazy"
        onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
      {loaded && crop && <span className={s.target} style={{
        left: (0.5 + (crop.x - width / 2) * fit / ratio) * 100 + '%',
        top: (0.5 + (crop.y - height / 2) * fit) * 100 + '%',
        width: crop.width * fit / ratio * 100 + '%', height: crop.height * fit * 100 + '%',
      }} />}
      {loaded && crop && <span className={s.focus}>
        <span className={s.region} style={{ width: crop.width * zoom / ratio * 100 + '%', height: crop.height * zoom * 100 + '%' }}>
          <img alt="" draggable={false} src={detail || src} onError={() => setDetailFailed(true)} style={detail ? undefined : {
            width: width / crop.width * 100 + '%', height: height / crop.height * 100 + '%',
            left: -crop.x / crop.width * 100 + '%', top: -crop.y / crop.height * 100 + '%',
          }} />
        </span>
      </span>}
    </span>
    <span className={s.meta}>
      <span>{width} × {height}</span>
      {crop && <><span>X {crop.x} · Y {crop.y}</span><strong>{crop.width} × {crop.height}</strong></>}
    </span>
  </button>;
}
