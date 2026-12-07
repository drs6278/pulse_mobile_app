import type { Compatibility } from '@/lib/schedule/types';
import type { PulseTextTone } from '../ui/text';

// Short schedule-fit lines for lists (feed cards, calendar activities).
export const fitLabels: Record<Compatibility, { text: string; tone: PulseTextTone }> = {
  compatible: { text: 'Fits your schedule', tone: 'accent' },
  conflicting: { text: 'Conflicts with your schedule', tone: 'danger' },
  unknown: { text: 'Couldn’t check your schedule', tone: 'muted' },
};
