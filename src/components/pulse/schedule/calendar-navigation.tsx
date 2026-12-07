import { DateTime } from 'luxon';
import { useState } from 'react';
import { PanResponder, Pressable, StyleSheet, View } from 'react-native';
import { PulseColors as C, PulseRadius, PulseSpacing } from '@/constants/pulse-theme';
import { useCalendarEntries } from '@/hooks/use-calendar-entries';
import { Button, IconButton, PulseIcon, PulseText } from '../ui';

export function CalendarNavigation({ selected, zone, onSelect }: { selected: string; zone: string; onSelect: (date: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [month, setMonth] = useState(selected);
  const day = DateTime.fromISO(selected, { zone });
  const cursor = expanded ? DateTime.fromISO(month, { zone }) : day;
  const first = expanded ? cursor.startOf('month').startOf('week') : day.startOf('week');
  const end = expanded ? cursor.endOf('month').endOf('week').plus({ milliseconds: 1 }) : first.plus({ days: 7 });
  const calendar = useCalendarEntries({ start: first.toMillis(), end: end.toMillis() });
  const today = DateTime.now().setZone(zone).toISODate();
  const move = (amount: number) => expanded ? setMonth(cursor.plus({ months: amount }).toISODate()!) : onSelect(day.plus({ weeks: amount }).toISODate()!);
  const gesture = PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => !expanded && Math.abs(g.dx) > 20 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
    onPanResponderRelease: (_, g) => { if (Math.abs(g.dx) > 45) move(g.dx < 0 ? 1 : -1); },
  });
  const days = Math.round(end.diff(first, 'days').days);
  const unit = expanded ? 'month' : 'week';
  return <View style={styles.container}>
    <View style={styles.toolbar}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${cursor.toFormat('MMMM yyyy')}, ${expanded ? 'show week' : 'show month'}`} accessibilityState={{ expanded }} onPress={() => { setMonth(selected); setExpanded(!expanded); }} hitSlop={4} style={({ pressed }) => [styles.monthToggle, pressed && styles.pressed]}>
        <PulseText variant="heading">{cursor.toFormat('MMMM yyyy')}</PulseText>
        <PulseIcon name={expanded ? 'chevronUp' : 'chevronDown'} size={18} color={C.accent} />
      </Pressable>
      <IconButton icon="back" label={`Previous ${unit}`} onPress={() => move(-1)} />
      <Button compact label="Today" onPress={() => { onSelect(today!); setExpanded(false); }} />
      <IconButton icon="next" label={`Next ${unit}`} onPress={() => move(1)} />
    </View>
    <View {...gesture.panHandlers} style={styles.grid}>
      {Array.from({ length: days / 7 }, (_, row) => <View key={row} style={styles.week}>
        {Array.from({ length: 7 }, (_, col) => {
          const date = first.plus({ days: row * 7 + col }), iso = date.toISODate()!;
          const active = iso === selected, isToday = iso === today;
          const outside = expanded && date.month !== cursor.month && !active;
          const hasEntries = [...calendar.occurrences, ...calendar.events].some(item => item.start < date.plus({ days: 1 }).toMillis() && date.toMillis() < item.end);
          return <Pressable key={iso} accessibilityRole="button" accessibilityState={{ selected: active }} accessibilityLabel={date.toFormat('cccc, MMMM d, yyyy') + (isToday ? ', today' : '') + (!calendar.complete ? ', entries unavailable' : hasEntries ? ', has entries' : ', no entries')} onPress={() => { onSelect(iso); setExpanded(false); }} style={[styles.day, isToday && styles.today, active && styles.selected]}>
            {row === 0 && <PulseText variant="caption" tone={active ? 'onAccent' : 'muted'}>{date.toFormat('ccc')}</PulseText>}
            <PulseText variant="label" tone={active ? 'onAccent' : outside ? 'muted' : isToday ? 'accent' : 'default'}>{date.day}</PulseText>
            <View style={[styles.dot, calendar.complete && hasEntries && { backgroundColor: active ? C.onAccent : C.accent }]} />
          </Pressable>;
        })}
      </View>)}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: PulseSpacing.lg, paddingBottom: PulseSpacing.md, gap: PulseSpacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: PulseSpacing.xs },
  monthToggle: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: PulseSpacing.xs },
  pressed: { opacity: 0.55 },
  grid: { padding: PulseSpacing.xs, gap: PulseSpacing.xs, borderRadius: PulseRadius.lg, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  week: { flexDirection: 'row', gap: PulseSpacing.xs },
  day: { flex: 1, minHeight: 48, paddingVertical: PulseSpacing.xs, gap: 2, alignItems: 'center', justifyContent: 'center', borderRadius: PulseRadius.md, borderWidth: 1, borderColor: 'transparent' },
  today: { borderColor: C.accent },
  selected: { backgroundColor: C.accent, borderColor: C.accent },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: 'transparent' },
});
