import type {ToastT} from 'sonner';
import type {ThemeNotification,ThemeNotificationAction,ThemeNotificationsState} from '../../main/theme-notifications-types';

type Entry={raw:ToastT;item:ThemeNotification};
type Snapshot={state:ThemeNotificationsState;custom:boolean};
// Projects the existing Sonner queue; Sonner still owns expiration and promise updates.
export class ThemeNotificationCenter {
  private entries=new Map<string,Entry>();
  private listeners=new Set<()=>void>();
  private owner:object|null=null;
  private revision=0;
  private snapshot:Snapshot={state:{scopeId:'notifications-0',items:[]},custom:false};
  private enabled=false;
  private supported=true;
  private scope='';
  private rawIds=new Set<string|number>();
  private blocked=new Set<string|number>();
  constructor(private dismissNative:(id:string|number)=>void){}
  getSnapshot=()=>this.snapshot;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  private publish(){
    this.snapshot={state:{scopeId:this.snapshot.state.scopeId,items:this.supported?[...this.entries.values()].map(e=>e.item):[]},custom:this.enabled&&this.supported};
    this.listeners.forEach(fn=>fn());
  }
  setScope(scope:string){
    if(this.scope===scope)return;
    const previous=this.scope;this.scope=scope;
    this.snapshot={state:{scopeId:'notifications-'+ ++this.revision,items:[]},custom:false};
    this.entries.clear();
    if(previous)for(const id of this.rawIds){this.blocked.add(id);this.dismissNative(id);}
    this.publish();
  }
  claim(owner:object,enabled:boolean){
    if(enabled){this.owner=owner;this.enabled=true;}
    else if(this.owner===owner){this.owner=null;this.enabled=false;}
    else return;
    this.publish();
  }
  update(toasts:ToastT[]){
    const next=new Map<string,Entry>();let supported=true;
    this.rawIds=new Set(toasts.map(t=>t.id));
    for(const id of this.blocked)if(!this.rawIds.has(id))this.blocked.delete(id);
    for(const raw of toasts){
      if(raw.delete||raw.toasterId||this.blocked.has(raw.id))continue;
      const text=(v:unknown)=>v==null?'':typeof v==='string'||typeof v==='number'?String(v):null;
      const title=text(raw.title),description=text(raw.description),actions:ThemeNotification['actions']=[];
      let valid=!raw.jsx&&title!==null&&description!==null;
      for(const id of ['action','cancel'] as const){
        const action=raw[id];if(!action)continue;
        if(typeof action!=='object'||!('onClick' in action)||typeof action.onClick!=='function'||!('label' in action)||text(action.label)===null){valid=false;continue;}
        actions.push({id,label:text(action.label)!});
      }
      if(!valid){supported=false;continue;}
      const id=(typeof raw.id==='number'?'n:':'s:')+raw.id,old=this.entries.get(id);
      if(old?.raw===raw){next.set(id,old);continue;}
      const type=raw.type&&['success','info','warning','error','loading'].includes(raw.type)?raw.type as ThemeNotification['type']:'normal';
      next.set(id,{raw,item:{id,revision:++this.revision,type,title:title!,description:description!,actions:type==='loading'?[]:actions,
        dismissible:raw.dismissible!==false&&type!=='loading',duration:raw.duration===Infinity||type==='loading'?null:raw.duration??4000}});
    }
    if(supported===this.supported&&next.size===this.entries.size&&[...next].every(([id,e])=>this.entries.get(id)===e))return;
    this.entries=next;this.supported=supported;this.publish();
  }
  execute(request:ThemeNotificationAction){
    if(!this.snapshot.custom||request.scopeId!==this.snapshot.state.scopeId)return false;
    const entry=this.entries.get(request.id);if(!entry||entry.item.revision!==request.revision)return false;
    const raw=entry.raw;
    if(request.action==='dismiss'){
      if(!entry.item.dismissible)return false;
      // The mounted Sonner renderer invokes onDismiss when it receives toast.dismiss.
      this.entries.delete(request.id);this.publish();this.dismissNative(raw.id);return true;
    }
    if(!entry.item.actions.some(a=>a.id===request.action))return false;
    const action=raw[request.action];
    if(!action||typeof action!=='object'||!('onClick' in action)||typeof action.onClick!=='function')return false;
    // Invalidate before invoking a host callback so double clicks cannot run it twice.
    this.entries.delete(request.id);this.publish();
    const event=new MouseEvent('click',{bubbles:true,cancelable:true});
    try{action.onClick(event as any);}
    finally{if(request.action==='cancel'||!event.defaultPrevented)this.dismissNative(raw.id);else this.update([raw,...[...this.entries.values()].map(e=>e.raw)]);}
    return true;
  }
}
