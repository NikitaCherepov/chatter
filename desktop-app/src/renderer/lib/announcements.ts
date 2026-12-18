import type { UiSettings } from './api';

const mediaScenes = ['newspapers', 'transcription', 'subtitles'] as const;
const scenes = ['split', 'detach', 'panels', 'widgets', 'themes', 'shells', 'helper'] as const;
export type TourScene = typeof scenes[number] | typeof mediaScenes[number] | 'telegram' | 'features' | 'experimental'
  | 'rooms-bots' | 'rooms-invite' | 'rooms-create' | 'rooms-nuances';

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
  lessonTitleKey?: string;
  slides: AnnouncementSlide[];
};

export const CHATTER_TOUR: Announcement = {
  id: 'chatter_3_0_v2',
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
export const DESKTOP_ANNOUNCEMENTS: Announcement[] = [
  CHATTER_TOUR,
  {
    id: 'welcome_v2',
    slides: [
      {
        id: 'telegram', demo: 'telegram',
        titleKey: 'onboarding.welcome.telegram.title',
        bodyKey: 'onboarding.welcome.telegram.body',
      },
      {
        id: 'features', demo: 'features',
        titleKey: 'onboarding.welcome.features.title',
        bodyKey: 'onboarding.welcome.features.body',
      },
      {
        id: 'experimental', demo: 'experimental',
        titleKey: 'onboarding.welcome.experimental.title',
        bodyKey: 'onboarding.welcome.experimental.body',
      },
    ],
  },
  {
    id: 'media_v1',
    slides: mediaScenes.map(demo => ({
      id: demo, demo,
      titleKey: 'onboarding.tour.' + demo + '.title',
      bodyKey: 'onboarding.tour.' + demo + '.body',
    })),
  },
  {
    id: 'rooms_v2',
    lessonTitleKey: 'onboarding.tour.rooms',
    slides: [
      {
        id: 'rooms-bots', demo: 'rooms-bots',
        titleKey: 'onboarding.rooms.bots.title',
        bodyKey: 'onboarding.rooms.bots.body',
      },
      {
        id: 'rooms-create', demo: 'rooms-create',
        titleKey: 'onboarding.rooms.create.title',
        bodyKey: 'onboarding.rooms.create.body',
      },
      {
        id: 'rooms-invite', demo: 'rooms-invite',
        titleKey: 'onboarding.rooms.invite.title',
        bodyKey: 'onboarding.rooms.invite.body',
      },
      {
        id: 'rooms-nuances', demo: 'rooms-nuances',
        titleKey: 'onboarding.rooms.nuances.title',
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
