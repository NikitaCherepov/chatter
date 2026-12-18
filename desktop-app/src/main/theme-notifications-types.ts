export type ThemeNotification={
  id:string;revision:number;type:'normal'|'success'|'info'|'warning'|'error'|'loading';
  title:string;description:string;dismissible:boolean;duration:number|null;
  actions:{id:'action'|'cancel';label:string}[];
};
export type ThemeNotificationsState={scopeId:string;items:ThemeNotification[]};
export type ThemeNotificationAction={type:'notificationAction';scopeId:string;id:string;revision:number;action:'dismiss'|'action'|'cancel'};
