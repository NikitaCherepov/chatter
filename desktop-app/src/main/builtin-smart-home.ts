export const builtinSmartHome = {
  id: 'smart-home',
  name: 'Умный дом',
  defaultSize: { width: 340, height: 300 },
  legacyDrafts: [
    'd06d1478c6ebfdd996f64f6a11df35cf9914b4a1822f92eb9444ec3961de3ec3',
    '5ce91653beff21eeddb20ea039f74fe46fa2f82f83f33406009e395c2e1d4d40',
    'e9ed3b861631a1b82d9ad559fcdf508f3457bb36bce4b6fed442b34b73a12548',
    'ef5cec7f597ee5d884fc586a70da0b64d60ad2e2578f76f1ceec38da0fd00722',
    'fa65ad458fe896934932328c7c8e2de96fb93e1eff252972ed209dea3695529d',
  ],
  source: `import React from 'react';
import {
  Button, Select, Toggle, WidgetMetric, WidgetRow, WidgetSurface,
  defineWidget, useTool, useToolResource, useThemeStorage, useWidget,
} from '@chatter/ui';

type Reading = {
  type: string;
  state?: { instance: string; value: boolean | number | string };
  parameters?: { unit?: string };
};
type DeviceOption = { id: string; name: string; room?: string };
type Device = DeviceOption & { capabilities?: (Reading | string)[]; properties?: Reading[] };
type ToolStatus = { status?: string; error?: { code?: string; message?: string } };
const labels: Record<string, string> = {
  humidity: 'Влажность', temperature: 'Температура', brightness: 'Яркость',
  illumination: 'Освещённость', battery_level: 'Заряд', power: 'Мощность', fan_speed: 'Скорость',
};

function Cottage({ lit }: { lit: boolean }) {
  return (
    <svg viewBox="0 0 152 108" aria-hidden="true" fill="currentColor">
      <circle cx="109" cy="30" r="26" opacity=".1" />
      <circle cx="109" cy="30" r="18" fill="#ffcc72" />
      <path d="M5 83Q33 41 59 59T111 58Q138 40 151 64V90H5Z" opacity=".2" />
      <path d="M26 88V56m-8 9 8-18 8 18h-4l8 13H14l8-13zm103 25V53m-10 9 10-25 10 25h-5l9 17h-28l9-17z" />
      <path d="M42 88V61l20-22h30l20 22v27Z" fill="var(--bg-primary)" />
      <path d="M81 86V60h31v26Z" opacity=".33" />
      <path d="M84 42V29h9v13m-33-4h35l22 24H82Z" />
      <path d="M37 62 61 37l24 25M42 60v27h70V61M12 88h125" fill="none" stroke="currentColor"
        strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />
      <path d="M53 85V68a8 8 0 0 1 16 0v17Z" />
      <g fill={lit ? '#ffcc72' : 'var(--bg-primary)'} style={{ filter: lit ? 'drop-shadow(0 0 5px #ffb13e)' : undefined }}>
        <circle cx="61" cy="53" r="4" stroke="currentColor" strokeWidth="2" />
        <path d="M89 67h6v10h-6zm9 0h6v10h-6z" />
      </g>
      <path d="M64 94h22m8 0h6M21 30h8m-4-4v8m17-18h5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export default defineWidget({
  controller() {
    const [id, setId, storage] = useThemeStorage('deviceId', '');
    const catalog = useToolResource<{ devices?: DeviceOption[]; yandex_refresh?: ToolStatus }>(
      'get_smart_devices', {}, { scope: 'account' },
    );
    const state = useToolResource<ToolStatus & { device?: Device; stale?: boolean }>(
      'get_smart_devices', { device_id: id }, { scope: 'account', enabled: Boolean(id) && storage.ready, intervalMs: 60000 },
    );
    const action = useTool<ToolStatus | string>('control_smart_home', { scope: 'account' });
    const [commandError, setCommandError] = React.useState('');
    const device = state.data?.device?.id === id ? state.data.device : undefined;
    const capabilities = device?.capabilities ?? [];
    const power = capabilities.find(item => (typeof item === 'string' ? item : item.type).endsWith('on_off'));
    const isOn = typeof power === 'object' && typeof power.state?.value === 'boolean' ? power.state.value : undefined;
    const readings = [
      ...(device?.properties ?? []),
      ...capabilities.filter((item): item is Reading => typeof item === 'object' && item !== power),
    ].filter(item => item.state);
    const options = (catalog.data?.devices ?? []).map(item => ({ value: item.id, label: item.name, hint: item.room }));
    if (device && !options.some(item => item.value === id)) options.push({ value: id, label: device.name, hint: device.room });

    async function setPower(next: boolean) {
      if (!power || action.running) return;
      setCommandError('');
      const result = await action.run({ device_id: id, action: next ? 'on' : 'off' });
      if (!result.ok) return setCommandError(result.error);
      const data = result.value;
      if (typeof data === 'string' ? data.startsWith('Success:') : data?.status === 'success') state.refresh();
      else setCommandError((typeof data === 'string' ? data : data?.error?.message) || 'Команда не подтверждена');
    }

    const feedback = storage.error || commandError || state.error
      || (state.data?.error?.code === 'device_not_found' ? 'Устройство не найдено' : state.data?.error?.message)
      || catalog.error || (!options.length && catalog.data?.yandex_refresh?.error?.message);
    return {
      id, options, readings, feedback, isOn, setPower, power: Boolean(power), room: device?.room,
      setId(value: string) { setCommandError(''); setId(value); },
      refresh() { catalog.refresh(); if (id) state.refresh(); },
      ready: storage.ready, loading: !storage.ready || (id ? state.loading : catalog.loading),
      running: action.running, stale: state.data?.stale,
    };
  },
  view({ id, options, readings, feedback, isOn, power, room, setPower, setId, refresh, ready, loading, running, stale }) {
    const { width = 320, height = 240 } = useWidget()?.layout ?? {};
    const strip = height < 68;
    const compact = strip || width < 220 || height < 160;
    const empty = !options.length && !loading;
    const message = running ? 'Отправка…' : loading ? 'Загрузка…' : stale ? 'Показания устарели'
      : empty ? 'Нет устройств' : !id ? 'Выберите устройство' : isOn !== undefined ? (isOn ? 'Включено' : 'Выключено')
      : power ? 'Питание' : readings.length ? 'Показания' : 'Нет показаний';
    const error = feedback === 'runtime_tool_unavailable' ? 'Умный дом недоступен'
      : feedback === 'runtime_access_denied' ? 'Нет доступа к инструментам' : feedback;
    const showScene = width >= 150 && height >= (readings.length ? 176 : 100);
    const notice = error || (!showScene && (stale || running || loading || empty) && message);
    const buttons = power && isOn === undefined;
    const available = strip ? width - (buttons ? 178 : power ? 132 : 100) : width;
    const visible = height < 96 ? readings.slice(0, available >= 90 ? 2 : available >= 50 ? 1 : 0) : readings;
    const controls = power && (isOn === undefined
      ? <WidgetRow className="home__buttons">
          <Button disabled={running} aria-label="Включить устройство" onClick={() => setPower(true)}>Вкл</Button>
          <Button disabled={running} aria-label="Выключить устройство" onClick={() => setPower(false)}>Выкл</Button>
        </WidgetRow>
      : <Toggle label="Питание" hideLabel disabled={running} checked={isOn} onCheckedChange={setPower} />);

    return (
      <div className="home" data-compact={compact || undefined} data-strip={strip || undefined}>
        <style>{\`
          .home {
            display: flex; flex-direction: column; box-sizing: border-box; height: 100%; padding: 12px; gap: 10px;
            font: var(--font-ui); color: var(--text-primary); --tint: color-mix(in srgb, var(--accent) 12%, transparent);
          }
          .home__scene {
            flex: 1 1 0; min-height: min(60px, 40%); display: flex; align-items: center; justify-content: space-between;
            padding-left: 5%; border-radius: var(--appearance-radius, 10px);
            background: linear-gradient(110deg, var(--tint), color-mix(in srgb, var(--accent) 23%, transparent));
          }
          .home__scene svg { width: 48%; height: 100%; flex: none; color: var(--accent-icon, var(--accent)); }
          .home__summary { min-width: 0; display: grid; gap: 3px; font-size: calc(16px * var(--appearance-ui-scale, 1)); line-height: 1.2; }
          .home__summary small { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-secondary); }
          .home__notice { max-height: 24%; overflow: auto; overflow-wrap: anywhere; font-size: 12px; line-height: 1.3; }
          .home__values { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 112px), 1fr));
            min-height: 0; max-height: 42%; gap: 6px; overflow: auto; overflow-wrap: anywhere; }
          .home__metric { padding: 6px 10px; background: var(--bg-secondary); border-radius: var(--appearance-radius, 8px); }
          .home .home__controls { flex: none; display: flex; flex-direction: row-reverse; align-items: center; padding: 0; gap: 10px; }
          .home__controls > div { flex: 1; }
          .home .home__buttons { flex-wrap: nowrap; gap: 3px; }
          .home .home__buttons button { padding: 3px 6px; }
          .home[data-compact] { padding: 4px; gap: 4px; justify-content: center; }
          .home[data-compact] .home__summary { font-size: 12px; }
          .home[data-compact] .home__values { grid-template-columns: repeat(auto-fit, minmax(min(100%, 74px), 1fr)); max-height: none; }
          .home[data-compact] .home__metric { padding: 3px; }
          .home[data-compact] .home__metric > span:first-child { font-size: 14px; }
          .home[data-compact] .home__controls { gap: 4px; }
          .home[data-compact] .home__buttons button { padding: 1px 3px; font-size: 11px; }
          .home[data-strip] { flex-direction: row; align-items: center; }
          .home[data-strip] .home__controls { flex: 1; }
          .home[data-strip] .home__values { max-width: 48%; }
          .home[data-strip] .home__notice { max-width: 42%; max-height: 100%; }
          @container widgetViewport (height < 96px) {
            .home[data-compact] .home__values { display: flex; justify-content: space-evenly; gap: 4px; }
            .home[data-compact] .home__metric { padding: 0; background: none; white-space: nowrap; }
            .home__metric > span:last-child { display: none; }
          }
          @container widgetViewport (width < 135px) {
            .home[data-compact] .home__metric > span:first-child { font-size: 12px; }
            .home__notice { max-height: 50%; text-align: center; font-size: 11px; }
            .home .home__controls:has(.home__buttons) { flex-direction: column-reverse; align-items: stretch; }
            .home .home__buttons, .home .home__buttons button { flex: 1; }
            .home .home__refresh { padding: 2px; font-size: 11px; }
          }
        \`}</style>
        {showScene && <div className="home__scene">
          <div className="home__summary">
            <small title={room}>{room || 'Умный дом'}</small>
            <strong role="status">{error && !stale ? 'Ошибка' : message}</strong>
          </div>
          <Cottage lit={isOn === true} />
        </div>}
        {notice && <div className="home__notice" role={error ? 'alert' : 'status'} title={notice} aria-label={notice}>
          {strip && width < 200 ? (error || stale ? '⚠' : '…') : notice}
        </div>}
        {visible.length > 0 && !(notice && height < 96) && <div className="home__values">{visible.map((item, index) => {
          const { instance, value } = item.state!;
          const unit = item.parameters?.unit;
          return <WidgetMetric key={item.type + instance + index} className="home__metric" label={labels[instance] ?? instance}
            value={typeof value === 'boolean' ? (value ? 'Да' : 'Нет') : value}
            unit={unit === 'unit.percent' ? '%' : unit?.includes('celsius') ? '°C' : undefined} />;
        })}</div>}
        {empty ? <Button className="home__refresh" onClick={refresh}>Обновить</Button> :
          <WidgetSurface className="home__controls" layout="card" aria-label="Умный дом"
            controls={<Select ariaLabel="Устройство" value={id} onChange={setId} options={options}
              placeholder={loading ? 'Загрузка…' : 'Устройство'} compact={compact} floatingMinWidth={180}
              disabled={!ready || !options.length || running} />}
            actions={controls} />}
      </div>
    );
  },
});
`,
};
