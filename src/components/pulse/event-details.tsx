import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, View } from 'react-native';

import { PulseColors as C, PulseRadius, PulseSpacing } from '@/constants/pulse-theme';
import { useEventPermission } from '@/hooks/use-event-permission';
import { communityRpc, summaries, type Engagement } from '@/lib/community';
import { fetchEventById, type PulseEvent } from '@/lib/event-query';
import { directionsUrl, eventPin, httpsLink } from '@/lib/event-map';
import { eventWhen } from '@/lib/event-time';
import { goingCount } from '@/lib/rsvp-repository';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';
import { useRSVPs } from '@/providers/rsvp-provider';
import { EventDiscussion, useVote } from './community';
import { CommentCountPill } from './event-card';
import { ClubInvitations, ClubRestrictions, ClubToolsPanel, EventFeedback, EventReviews, OrganizerComposer } from './club-tools';
import { DeleteEventButton } from './delete-event-button';
import { EventActionBar, useScheduleFit } from './schedule/event-actions';
import { EventPhoto } from './ui/event-photo';
import { ActionSheet, Button, IconButton, InfoCard, InfoRow, InlineMessage, PulseText, Screen, TitleHeader, VoteControl, type PulseTextTone } from './ui';

export function SupabaseEventScreen({ id, photoError }: { id: string; photoError?: string }) {
  const { session } = useAuth();
  const [result, setResult] = useState<{ key: string; event: PulseEvent | null; error: string | null } | null>(null);
  const [revision, setRevision] = useState(0);
  const [commentVersion, setCommentVersion] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  useFocusEffect(useCallback(() => { setRevision(value => value + 1); }, []));
  const reload = () => setRevision(value => value + 1);
  const key = `${id}:${revision}`;
  const current = result?.key === key ? result : null;
  const loading = !current;
  const event = current?.event;
  const allowed = useEventPermission(event, session?.user.id);
  const canDelete = useEventPermission(event, session?.user.id, 'delete');
  const error = current?.error;
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    void (async () => {
      try {
        // Existing discovery/details remain usable before scheduling is deployed.
        const data = await fetchEventById(supabase, id, controller.signal, { allowBasic: true });
        if (active) setResult({ key, event: data, error: data ? null : 'This event is no longer available.' });
      } catch {
        if (active) setResult({ key, event: null, error: 'Unable to load this event. Please try again.' });
      }
    })();
    return () => { active = false; controller.abort(); };
  }, [id, key]);
  const header = <TitleHeader title="Event details" right={<>
    <IconButton icon="refresh" label="Refresh event" onPress={reload} />
    {allowed && event && <IconButton icon="more" label="Event options" onPress={() => setMenuOpen(true)} />}
  </>} />;
  return <Screen onRefresh={reload} refreshing={loading} header={header} footer={event && !error ? <EventActionBar key={event.id} event={event} /> : undefined}>
    <View style={{ padding: PulseSpacing.lg, gap: PulseSpacing.lg }}>
      <InlineMessage text={photoError ? `Your event was posted, but the photo didn’t upload: ${photoError} You can add it from Edit event.` : null} error />
      {loading ? <ActivityIndicator accessibilityLabel="Loading event" color={C.accent} />
        : error ? <View accessibilityRole="alert" style={{ gap: PulseSpacing.md }}><PulseText>{error}</PulseText><Button label="Try again" onPress={reload} /></View>
        : event && <>
          {event.pulse_image_path && <EventPhoto path={event.pulse_image_path} style={{ height: 220, borderRadius: PulseRadius.lg }} />}
          <View style={{ gap: PulseSpacing.xs }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: PulseSpacing.sm }}>
              <PulseText variant="label" tone="accent">{event.category}</PulseText>
              {event.pulse_cancelled && <View style={{ paddingHorizontal: PulseSpacing.sm, paddingVertical: 2, borderRadius: PulseRadius.sm, borderWidth: 1, borderColor: C.danger }}><PulseText variant="caption" tone="danger">Canceled</PulseText></View>}
            </View>
            <PulseText variant="display" accessibilityRole="header">{event.title}</PulseText>
          </View>
          <EventEngagement eventId={event.id} version={`${revision}:${commentVersion}`} />
          <EventInfoCard event={event} revision={revision} />
          {session && <View key={session.user.id + ':' + event.id} style={{ gap: 8 }}>
            <ClubToolsPanel label="Event reviews"><EventReviews event={event.id} /></ClubToolsPanel>
            <ClubToolsPanel label="Private feedback"><EventFeedback event={event.id} /></ClubToolsPanel>
            {!!event.club_id && canDelete && <ClubToolsPanel label="Attendee restrictions">
              <ClubRestrictions club={event.club_id} event={event.id} />
            </ClubToolsPanel>}
            {allowed && <OrganizerComposer event={event.id} />}
            {!!event.club_id && allowed && event.pulse_visibility === 'private' &&
              <ClubToolsPanel label="Manage invitations"><ClubInvitations club={event.club_id} event={event.id} /></ClubToolsPanel>}
          </View>}
          {canDelete && <DeleteEventButton key={`delete:${session?.user.id}:${event.id}:${event.pulse_revision}`} event={event} />}
          <EventDiscussion key={`discussion:${session?.user.id}:${event.id}:${revision}`} eventId={event.id} onCommentsChanged={() => setCommentVersion(value => value + 1)} />
          {menuOpen && <ActionSheet visible title="Event options" onClose={() => setMenuOpen(false)} actions={[
            { label: 'Edit event', onPress: () => router.push({ pathname: '/edit-event', params: { id: event.id } }) },
            ...(event.club_id ? [{ label: 'Cancel club event', danger: true, onPress: () => { void communityRpc('cancel_club_event', { p_event: event.id }).then(reload).catch(() => setResult({ key, event, error: 'Unable to cancel club event. Refresh and try again.' })); } }] : []),
          ]} />}
        </>}
    </View>
  </Screen>;
}

// The event's own votes and comment count, refetched when the page or its discussion changes.
function EventEngagement({ eventId, version }: { eventId: string; version: string }) {
  const [engagement, setEngagement] = useState<Engagement | undefined>();
  const [loadError, setLoadError] = useState('');
  const votes = useVote('event', engagement, setEngagement);
  useEffect(() => {
    let active = true;
    void summaries('event', [eventId]).then(rows => { if (active) { setEngagement(rows[0]); setLoadError(''); } }).catch(e => { if (active) setLoadError(e.message); });
    return () => { active = false; };
  }, [eventId, version]);
  return <View style={{ gap: PulseSpacing.xs }}>
    {engagement && <View style={{ flexDirection: 'row', alignItems: 'center', gap: PulseSpacing.sm }}>
      <VoteControl score={Number(engagement.score)} myVote={engagement.my_vote} disabled={votes.busy} onVote={direction => void votes.cast(direction)} />
      <CommentCountPill count={engagement.comment_count} />
    </View>}
    <InlineMessage text={votes.error || loadError} error />
  </View>;
}

const fitDetail = {
  compatible: { text: 'Fits your schedule', tone: 'accent' },
  conflicting: { text: 'Conflicts with your schedule · you can still go', tone: 'danger' },
  unknown: { text: 'Couldn’t check your schedule', tone: 'muted' },
} as const satisfies Record<string, { text: string; tone: PulseTextTone }>;

function EventInfoCard({ event, revision }: { event: PulseEvent; revision: number }) {
  const when = eventWhen(event);
  const fit = useScheduleFit(event);
  const fitLine = fit && !event.pulse_cancelled ? fitDetail[fit] : null;
  const pin = eventPin(event);
  const joinUrl = event.pulse_place?.kind === 'online' ? event.pulse_place.url : undefined;
  const [linkError, setLinkError] = useState('');
  function openLink(url: string) {
    setLinkError('');
    void Linking.openURL(url).catch(() => setLinkError('Unable to open the link.'));
  }
  return <InfoCard>
    <InfoRow icon="date" title={when.date} detail={when.time} extra={fitLine} />
    <InfoRow icon="pin" title={event.location}>
      {pin && <Button compact label="Directions" onPress={() => openLink(directionsUrl(pin))} />}
      {joinUrl && httpsLink(joinUrl) && <Button compact label="Join online" onPress={() => openLink(joinUrl)} />}
      {!!linkError && <InlineMessage text={linkError} error />}
    </InfoRow>
    <AttendanceRow event={event} revision={revision} />
    {event.club_id && <InfoRow icon="people" title="Hosting club" href={{ pathname: '/clubs', params: { id: event.club_id } }} />}
    {event.created_by && <InfoRow icon="account" title="Organizer profile" href={{ pathname: '/student-profile', params: { id: event.created_by } }} />}
    {!!event.pulse_age_min && <InfoRow icon="info" title={`${event.pulse_age_min}+`} detail="Self-reported age eligibility required" />}
  </InfoCard>;
}

// Refetched on page refresh and whenever your own RSVP changes, so tapping "I'm going" updates it.
function AttendanceRow({ event, revision }: { event: PulseEvent; revision: number }) {
  const rsvps = useRSVPs();
  const going = rsvps.data?.find(item => String(item.event_id) === String(event.id))?.status === 'going';
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    // A failed count just hides the row; the rest of the page still works.
    goingCount(supabase, String(event.id), controller.signal).then(value => value, () => null).then(value => { if (!controller.signal.aborted) setCount(value); });
    return () => controller.abort();
  }, [event.id, going, revision]);
  if (count === null) return null;
  const others = Math.max(0, count - (going ? 1 : 0));
  const title = count === 0 ? 'No one going yet' : `${count} going`;
  const detail = going ? (others ? `You and ${others} ${others === 1 ? 'other' : 'others'}` : 'Just you so far') : count === 0 && !event.pulse_cancelled ? 'Be the first to RSVP' : null;
  return <InfoRow icon="attendees" title={title} detail={detail} />;
}
