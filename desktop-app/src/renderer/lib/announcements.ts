import TelegramIcon from '../assets/integrations/telegram.webp';
import Rooms1 from '../assets/integrations/rooms_1.webp';
import Rooms2 from '../assets/integrations/rooms_2.webp';
import Rooms3 from '../assets/integrations/rooms_3.webp';
import Rooms4 from '../assets/integrations/rooms_4.webp';
import type { UiSettings } from './api';

const scenes = ['split', 'detach', 'panels', 'widgets', 'themes', 'shells', 'helper'] as const;
export type TourScene = typeof scenes[number];

/** A single slide inside an announcement. */
export type AnnouncementSlide = {
  /** Unique id among slides of this announcement. */
  id: string;
  /** i18n key for the slide title (Markdown). */
  titleKey: string;
  /** i18n key for the slide body (Markdown). */
  bodyKey: string;
  /** Optional imported image to display above the text. */
  image?: string;
  demo?: TourScene;
};

/** A named multi-slide announcement shown to users who have not seen it yet. */
export type Announcement = {
  /** Unique announcement id stored in `seen_announcements` on the server. */
  id: string;
  slides: AnnouncementSlide[];
};

export const CHATTER_TOUR: Announcement = {
  id: 'chatter_3_0',
  slides: scenes.map(demo => ({
    id: demo, demo,
    titleKey: 'onboarding.tour.' + demo + '.title',
    bodyKey: 'onboarding.tour.' + demo + '.body',
  })),
};

/**
 * Registry of all announcements that ever existed.
 *
 * To add a new feature announcement, append a new `Announcement` entry
 * to this array.  Once all users have seen it and the announcement is
 * retired, it can be kept (it will be skipped for users who already saw
 * it) or removed from here — removing it has no effect on existing
 * `seen_announcements` on the server.
 */
const DESKTOP_ANNOUNCEMENTS: Announcement[] = [
  CHATTER_TOUR,
  {
    id: 'welcome_v1',
    slides: [
      {
        id: 'telegram',
        titleKey: 'onboarding.welcome.telegram.title',
        image: TelegramIcon,
        bodyKey: 'onboarding.welcome.telegram.body',
      },
      {
        id: 'features',
        titleKey: 'onboarding.welcome.features.title',
        bodyKey: 'onboarding.welcome.features.body',
      },
      {
        id: 'experimental',
        titleKey: 'onboarding.welcome.experimental.title',
        bodyKey: 'onboarding.welcome.experimental.body',
      },
    ],
  },
  {
    id: 'rooms_v1',
    slides: [
      {
        id: 'rooms-bots',
        titleKey: 'onboarding.rooms.bots.title',
        image: Rooms1,
        bodyKey: 'onboarding.rooms.bots.body',
      },
      {
        id: 'rooms-invite',
        titleKey: 'onboarding.rooms.invite.title',
        image: Rooms2,
        bodyKey: 'onboarding.rooms.invite.body',
      },
      {
        id: 'rooms-create',
        titleKey: 'onboarding.rooms.create.title',
        image: Rooms3,
        bodyKey: 'onboarding.rooms.create.body',
      },
      {
        id: 'rooms-nuances',
        titleKey: 'onboarding.rooms.nuances.title',
        image: Rooms4,
        bodyKey: 'onboarding.rooms.nuances.body',
      },
    ],
  },
];

/**
 * Returns announcements that the user has NOT seen yet, in registry order.
 */
export function getUnseenAnnouncements(
  settings: UiSettings | null | undefined,
): Announcement[] {
  if (!settings) return [];
  const seen = new Set(settings.seen_announcements ?? []);
  return DESKTOP_ANNOUNCEMENTS.filter((a) => !seen.has(a.id));
}
