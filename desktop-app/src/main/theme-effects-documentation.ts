export const THEME_EFFECTS_GUIDE=`# Effects, 3D and audio

All controls are headless: write your own markup, styling and animations. Effects/audio are
optional features. Existing themes do not need changes. See examples/effects/ for small reusable
components, not a mandatory layout.

## Bundled libraries

React projects may import three, @react-three/fiber, @react-three/drei, framer-motion and gsap.
For bundled dnd-kit packages and drag/sort behavior see drag-and-drop.md.
docs/libraries.json gives the exact installed versions. Imports load optional local bundles;
React is shared with the shell. Additional browser libraries can be declared in package.json
when the user allows downloads; see packages.md. Direct CDN imports are unavailable.
Use named imports (Canvas/useFrame, Float/Stars, motion/AnimatePresence, gsap). Only the listed
package roots are supported; GSAP plugin subpaths and other package subpaths are not supported.
Editor declarations are installed once in types/node_modules and linked from generated project
tsconfig.json. They do not count as theme source or travel in exported themes.

Three/Drei features requiring network downloads, external fonts or remote decoders are
unavailable. Prefer procedural geometry, Stars/Float and local, uncompressed GLB files; for
useGLTF disable Draco with its second argument false. Use local HDR textures instead of remote
environment presets. Do not assume every upstream helper works inside this isolated runtime.
Uncompressed GLB models may contain embedded PNG/JPEG textures: the loader's local blob/data
URLs work directly; do not extract and reassign those textures. Relative texture paths also
work when the referenced files are registered under assets/ beside the model. Remote texture
URLs and Draco/KTX2 worker decoders still require unsupported external resources.

## Local theme workers

Installed shell themes (themeId + project + appearance bridge) may create classic Workers from
local blob URLs. Ordinary message snippets keep worker-src none. Workers have no DOM, preload,
Electron or Node access; existing offline session/network rules still apply. General remote
worker URLs, package installation and external decoder resources remain unavailable.
A theme owns its worker API, lifecycle and error handling. Stop workers on disposal/account/chat
change, revoke blob URLs, bound tasks/results and terminate code that does not yield. Simulation
can use the theme's frame clock; raw JavaScript timers are not automatically paused by the app.
Never execute dynamically generated module code in the UI thread.

## Local assets

Place files under assets/ (nested folders allowed). Supported formats: PNG/JPEG/WebP/GIF,
MP3/WAV/OGG/M4A/FLAC, GLB/HDR, TTF/WOFF/WOFF2. Codec support follows the desktop runtime.
Import assetSource from @chatter/ui, or call chatter.assetSource('assets/model.glb') in HTML.
It returns an isolated URL for a registered asset, or an empty string if unavailable. Use this
URL for loaders, CSS fonts and images. Do not import binary files as JS modules. HTML may use
the same bridge; optional library imports are for React projects.

Asset files are discovered automatically; do not add an assets property to theme.json. Internal
shell.assets is an app-owned registry. Assets are saved, restored and exported with the theme.
Limits per theme: 128 assets, 32 MiB per file, 64 MiB combined. These are separate from the 256
runtime files / 1,500,000 source characters. ZIP imports/exports allow 1024 entries and 96 MiB
total uncompressed data. Keep loops and textures small for quick preview and low memory use.

## Personal files in an applied theme

For a file the user chooses at runtime, use useLocalAsset('scene.model') from @chatter/ui.
See examples/effects/ModelPicker.tsx for a full GLB viewer with replace/remove and error recovery.

- Use a stable slot key per model. The hook returns ready, available, busy, error, file, choose and remove.
  Wait for ready. When available is false show a preview placeholder. Only applied theme shells have
  this capability. Gallery samples, draft previews, widgets and code snippets cannot read personal files.
- Call choose('glb'), choose('image') (PNG, JPEG, GIF, WebP) or choose('hdr') directly in a user click.
  The native picker allows one selection. choose and remove resolve true on change. Cancellation leaves
  the current file intact. Check error for failures. remove() drops only the local copy.
- file is null or {name,size,url}. Use file.url directly in an image or loader. For GLB use a self-contained
  glTF 2 binary with embedded textures and useGLTF(url,false,false) to avoid fetching external decoders.
  Key the viewer by URL, clear loader caches and dispose owned resources on replacement. Isolate loaders
  in an error boundary. A valid header does not guarantee a renderable scene.
- The URL belongs to this view. Do not persist it or store file bytes in JSON. Chatter keeps the copy
  outside exported projects on this device for the server, account and theme ID. Reusing the same ID
  on this account restores its files. The limits are 32 MiB per file, 64 MiB total and 128 slots.
- HTML shells use chatter.subscribeLocalAssets(files=>...) (returns an unsubscribe function) and
  await chatter.changeLocalAsset(key,'glb'|'image'|'hdr'|'remove'). A null map means unavailable.
  File inputs are blocked. For message attachments use the composer picker, see media.md.

## Lifecycle and performance

const effects = useThemeEffects(); // @chatter/ui
// visible, enabled, intensity (0..1), reducedMotion, active, setPreferences(patch)

Use active to mount decorative Canvas scenes and start JS effects; scale motion/particle density
with intensity. Use dpr={[1,1.5]}, modest geometry and lighting. Do not animate the entire chat
or recreate scenes on streaming updates. A decorative canvas should not capture chat input.
Return cleanup from effects: cancel timers, revert GSAP contexts and dispose custom GPU resources.
Framer Motion and R3F own their normal component cleanup.

The app pauses requestAnimationFrame, CSS animations and GSAP's ticker while the shell is hidden
or minimized. On return pending frames resume. It suppresses CSS transitions/animations when
visual effects are disabled or the OS requests reduced motion. Arbitrary timers are not frozen;
use active for your own JS timelines. Do not depend on an animation finishing for a form to work.
Turning intensity to zero makes active false. HTML can subscribeThemeEnvironment for visibility
and preferences and use matchMedia for reduced motion; it owns its lifecycle cleanup.

## Sound and music

const audio = useThemeAudio(); // @chatter/ui
// soundEnabled, musicEnabled, soundVolume, musicVolume, activeSounds, error
audio.play('assets/click.wav', {volume:0.4, rate:1});
audio.tone(660,60,0.2); // sine tone: frequency Hz, duration milliseconds, relative volume
audio.stopSounds();
audio.music.play('assets/ambient.ogg',true); // true = loop; call from a user click
audio.music.pause(); audio.music.resume(); audio.music.stop();
// audio.music.asset and .status: idle/loading/playing/paused/error

Sounds and music start disabled. The user's device-local preferences survive theme changes.
Both hooks expose setPreferences(patch), which requires a genuine user gesture. Supported fields:
effectsEnabled, intensity, soundEnabled, musicEnabled, soundVolume, musicVolume. Numeric values
are 0..1. These same values are available in app settings. Do not enable audio on mount.
Music play/resume also requires a gesture. Enabling music alone never starts a track. Render a
Play button; a user can enable music and request play in the same click. Return booleans mean a
command was accepted by the bridge; playback state/error reports the eventual result.

Playback belongs to the app, not the isolated page: raw audio elements/Web Audio in the shell
are muted. Per-call volume cannot exceed the user's master volume. Sounds last at most 10 s;
up to 8 play concurrently with a limit of 20 starts/second. Tones accept 40..4000 Hz and
20..2000 ms. Rate is 0.25..4. Music is paused while hidden, resumes only a previously playing
track, and is ducked during message speech. Switching theme or reverting preview stops playback.
Pause/stop cancel pending loads. Report audio.error without blocking chat functionality.

For plain HTML use chatter.themeAudio(action,options), getThemeEnvironment and
subscribeThemeEnvironment. Actions are sound, tone, musicPlay, musicPause, musicResume,
musicStop and soundsStop. Options mirror the methods above. See chatter.d.ts for signatures.
`;

export const THEME_EFFECTS_EXAMPLES:Record<string,string>={
  'ModelPicker.tsx':`import React from 'react';
import {Canvas} from '@react-three/fiber';
import {Bounds,OrbitControls,useGLTF} from '@react-three/drei';
import {Button,useLocalAsset} from '@chatter/ui';

function Model({url}:{url:string}) {
  const {scene}=useGLTF(url,false,false);
  React.useEffect(()=>()=>{useGLTF.clear(url);},[url]);
  return <primitive object={scene}/>;
}

class ModelBoundary extends React.Component<React.PropsWithChildren,{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?<p role="alert">Cannot display this model. Choose another self-contained GLB.</p>:this.props.children;}
}

export function ModelPicker(){
  const model=useLocalAsset('scene.model');
  if(!model.ready)return null;
  if(!model.available)return <p>Apply this theme to choose a local model.</p>;
  return <section>
    <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
      <Button busy={model.busy} onClick={()=>void model.choose('glb')}>{model.file?'Replace GLB':'Choose GLB'}</Button>
      {model.file&&<><Button disabled={model.busy} onClick={()=>void model.remove()}>Remove</Button>
        <span style={{overflowWrap:'anywhere'}}>{model.file.name}</span></>}
    </div>
    {model.error&&<p role="alert">{model.error==='asset_limit'?'Choose a file up to 32 MiB (64 MiB total).':'Could not load the file. Try another GLB.'}</p>}
    {model.file&&<ModelBoundary key={model.file.url}>
      <div style={{height:'min(50vh,420px)'}}>
        <Canvas frameloop="demand" dpr={[1,1.5]}>
          <ambientLight intensity={1.4}/><directionalLight position={[4,5,6]} intensity={2}/>
          <React.Suspense fallback={null}><Bounds fit clip observe><Model url={model.file.url}/></Bounds></React.Suspense>
          <OrbitControls makeDefault/>
        </Canvas>
      </div>
    </ModelBoundary>}
  </section>;
}
`,
  'AmbientScene.tsx':`import React from 'react';
import {Canvas,useFrame} from '@react-three/fiber';
import {Float,Stars} from '@react-three/drei';
import {useThemeEffects} from '@chatter/ui';
import type {Mesh} from 'three';
function Orb({intensity,color}:{intensity:number;color:string}){
  const mesh=React.useRef<Mesh>(null);
  useFrame((_,delta)=>{if(mesh.current)mesh.current.rotation.y+=Math.min(delta,.05)*.14*intensity;});
  return <Float speed={.7*intensity} rotationIntensity={.15} floatIntensity={.3}>
    <mesh ref={mesh}><torusKnotGeometry args={[1,.22,96,12]}/><meshStandardMaterial color={color} roughness={.3} metalness={.8}/></mesh>
  </Float>;
}
export function AmbientScene(){const effects=useThemeEffects();
  if(!effects.active)return null;
  const color=getComputedStyle(document.documentElement).getPropertyValue('--color-text').trim();
  if(!color)return null; // Define the shared color in global.css.
  return <div aria-hidden="true" style={{position:'absolute',inset:0,pointerEvents:'none',opacity:.4}}>
    <Canvas dpr={[1,1.5]} camera={{position:[0,0,5]}}>
      <ambientLight intensity={.6}/><pointLight position={[3,4,5]} intensity={18}/>
      <Stars radius={45} depth={20} count={Math.round(600*effects.intensity)} fade speed={.3}/>
      <Orb intensity={effects.intensity} color={color}/>
    </Canvas>
  </div>;
}
`,
  'AnimatedPanel.tsx':`import React from 'react';
import {motion,AnimatePresence} from 'framer-motion';
import {gsap} from 'gsap';
import {useThemeEffects} from '@chatter/ui';
export function AnimatedPanel({open,children}:React.PropsWithChildren<{open:boolean}>){
  const effects=useThemeEffects(),ref=React.useRef<HTMLDivElement>(null);
  React.useEffect(()=>{if(!effects.active||!ref.current||!open)return;
    const context=gsap.context(()=>gsap.to('[data-glow]',{opacity:.7,duration:2,repeat:-1,yoyo:true,ease:'sine.inOut'}),ref);
    return()=>context.revert();
  },[effects.active,open]);
  return <AnimatePresence>{open&&<motion.div ref={ref} initial={{opacity:0,y:effects.active?8:0}}
    animate={{opacity:1,y:0}} exit={{opacity:0}} transition={{duration:effects.active?.18:0}}>
    <div data-glow aria-hidden="true" style={{height:1,background:'currentColor',opacity:.2}}/>{children}
  </motion.div>}</AnimatePresence>;
}
`,
  'AudioControls.tsx':`import React from 'react';
import {useThemeAudio} from '@chatter/ui';
export function AudioControls(){const audio=useThemeAudio();
  return <div>
    <label><input type="checkbox" checked={audio.soundEnabled} onChange={e=>audio.setPreferences({soundEnabled:e.target.checked})}/>Sounds</label>
    <button onClick={()=>audio.tone(660,60,.2)} disabled={!audio.soundEnabled}>Test sound</button>
    <button onClick={()=>{audio.setPreferences({musicEnabled:true});audio.music.play('assets/ambient.ogg');}}>Play music</button>
    <button onClick={audio.music.pause}>Pause</button><button onClick={audio.music.resume}>Resume</button><button onClick={audio.music.stop}>Stop</button>
    <span role="status">{audio.music.status}{audio.error&&': '+audio.error}</span>
  </div>;
}
`,
};
