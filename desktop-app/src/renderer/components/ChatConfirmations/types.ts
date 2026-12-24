import type { Dispatch, SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import type { MessageAttachment } from '../../lib/api';
import type { CommandAssessment } from '../../lib/auto-confirmation-service';
import type {
  DevopsConfirmationPayload,
  PcCommandConfirmationPayload,
  SuggestDevopsRunbookPayload,
  SuggestServerCredsUpdatePayload,
} from '../../lib/tools';

export type SetPending<T> = Dispatch<SetStateAction<T[]>>;

// Commands and browser actions share the submission lock with desktop notifications.
export type ConfirmationSubmissions = {
  t: TFunction;
  submittingConfirmationIds: ReadonlySet<string>;
  beginConfirmationSubmission: (id: string) => boolean;
  finishConfirmationSubmission: (id: string) => void;
};

type Review = { _reviewing?: boolean; _verdict?: string };
type CommandReview = Review & { assessment?: CommandAssessment | null };

export type PendingChatLink = { id: string; chat_id: number; title: string };
export type PendingRunbook = SuggestDevopsRunbookPayload & Review & { id: string };
export type PendingCredsUpdate = SuggestServerCredsUpdatePayload & { confirmation_id?: string };
export type PcCommandConfirmation = PcCommandConfirmationPayload & CommandReview;
export type DevopsConfirmation = DevopsConfirmationPayload &
  CommandReview & {
    needs_sudo_password?: boolean;
    sudo_password?: string;
    save_sudo_password?: boolean;
    needs_new_password?: boolean;
    new_password?: string;
    new_username?: string;
  };

export type BrowserActionConfirmation = {
  confirmation_id: string;
  action_type: 'open' | 'close_tab' | 'click' | 'fill' | 'press_key';
  description: string;
  url?: string;
  text?: string;
  key?: 'Enter' | 'Space';
  origin?: string;
  target_element?: {
    tag?: string;
    role?: string;
    text?: string;
    href?: string;
    inputType?: string;
    placeholder?: string;
    sensitive?: boolean;
  };
};

export type BrowserDownloadConfirmation = {
  confirmation_id: string;
  download_id: string;
  filename: string;
  url: string;
  mime_type?: string;
  total_bytes?: number;
  origin?: string | null;
};

export type FileActionConfirmation = {
  confirmation_id: string;
  action_type: 'read' | 'write';
  file_path: string;
  mode?: string;
  size_bytes?: number;
  content_preview?: string;
  start_line?: number;
  max_lines?: number;
};

export type EditFileLinesConfirmation = {
  confirmation_id: string;
  file_path: string;
  start_line: number;
  end_line: number;
  old_content_preview?: string;
  new_content_preview?: string;
};

export type CaptureConfirmation = {
  confirmation_id: string;
  purpose: string;
  camera_name: string;
  capture_type?: 'screen';
  display_id?: string;
};

export type EmailAttachment = Pick<MessageAttachment, 'url' | 'name' | 'mime_type' | 'size_bytes'>;
export type EmailConfirmation = {
  confirmation_id: string;
  from: string;
  to: string;
  subject: string;
  body: string;
  attachments: EmailAttachment[];
};
