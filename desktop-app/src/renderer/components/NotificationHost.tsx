import { accountScope } from '../lib/storage-identity';
import {useLayoutEffect,useSyncExternalStore} from 'react';
import {Toaster,toast,useSonner} from 'sonner';
import {ThemeNotificationCenter} from '../lib/theme-notifications';
import {useAuth} from '../lib/auth';

export const themeNotifications=new ThemeNotificationCenter(id=>toast.dismiss(id));
export function NotificationHost({theme}:{theme:'light'|'dark'}){
  const {toasts}=useSonner(),{user}=useAuth();
  const snapshot=useSyncExternalStore(themeNotifications.subscribe,themeNotifications.getSnapshot);
  useLayoutEffect(()=>themeNotifications.setScope(accountScope(user?.id ?? null)),[user?.id, user?.instance_id]);
  useLayoutEffect(()=>themeNotifications.update(toasts),[toasts]);
  // Keep the native renderer mounted: its timers/promise lifecycle remain authoritative.
  // Unsupported rich JSX notifications fall back to Sonner for the whole queue.
  return <Toaster position="top-right" richColors closeButton offset={52} theme={theme}
    style={snapshot.custom?{visibility:'hidden',pointerEvents:'none'}:undefined}/>;
}
