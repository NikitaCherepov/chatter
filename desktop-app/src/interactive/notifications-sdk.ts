import {useChatterState,getChatterSnapshot} from './chatter-state';
export type {ThemeNotification,ThemeNotificationsState} from '../main/theme-notifications-types';

/** Own the entire internal notification queue while render:true is mounted. */
export function useNotifications({render=true}:{render?:boolean}={}){
  const state=useChatterState({notifications:render,select:s=>({notifications:s.notifications})});
  const scope=state?.notifications?.scopeId;
  const items=state?.notifications?.items??[];
  const run=(id:string,action:'dismiss'|'action'|'cancel'):boolean=>{
    const item=items.find(n=>n.id===id),live=getChatterSnapshot()?.notifications;
    if(!item||!scope||live?.scopeId!==scope||!live.items.some(n=>n.id===id&&n.revision===item.revision))return false;
    return (window as any).chatter?.notificationAction(id,item.revision,action)===true;
  };
  return {ready:!!scope,items:items.map(item=>({...item,dismiss:()=>run(item.id,'dismiss'),actions:item.actions.map(action=>({...action,run:()=>run(item.id,action.id)}))})),
    dismiss:(id:string)=>run(id,'dismiss'),run};
}
