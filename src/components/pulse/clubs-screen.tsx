import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import { PulseColors as C, PulseRadius, PulseSpacing } from '@/constants/pulse-theme';
import { communityRpc, emptyClub, summaries, type Club, type ClubDraft, type ClubMember, type ClubRole, type Engagement } from '@/lib/community';
import { useUserResource } from '@/hooks/use-user-resource';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';
import { useEvents } from '@/providers/events-provider';
import { useRSVPs } from '@/providers/rsvp-provider';
import { useSavedEvents } from '@/providers/saved-events-provider';
import { defaultEventDraft, eventRow, validateNewEventDraft } from '@/lib/event-create';
import { EventFormFields } from './event-form';
import { ClubEventVisibility } from './club-event-visibility';
import { Button, Card, EmptyState, IconButton, InfoCard, InfoRow, InlineMessage, LoadingState, PreviewLink, PulseIcon, PulseText, Screen, Section, SegmentedControl, TitleHeader } from './ui';
import { ProfileField } from './profile/controls';
import { ClubRestrictions, ClubReviews, ClubTextAction, ClubToolsPanel, OrganizerComposer } from './club-tools';
import { VoteButtons } from './community';

const clubFields = [
  ['name', 'Name'], ['description', 'Description'], ['category', 'Category'], ['contact', 'Contact'],
  ['website', 'Website'], ['meeting_location', 'Meeting location'], ['image_url', 'Image URL'],
] as const;
const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

export default function ClubsScreen() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const { session } = useAuth();
  return <ClubSession key={`${session?.user.id}:${id}`} id={id} />;
}
function ClubSession({ id }: { id?: string }) {
  const [page, setPage] = useState(0), [top, setTop] = useState(false);
  const [memberPage, setMemberPage] = useState(0), [eventPage, setEventPage] = useState(0);
  const [draft, setDraft] = useState<ClubDraft | null>(null), [editing, setEditing] = useState<string | null>(null);
  const [eventDraft, setEventDraft] = useState<ReturnType<typeof defaultEventDraft> | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<{ message: string; label: string; action: () => Promise<unknown> } | null>(null);
  const lock = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const eventResource = useEvents(), rsvps = useRSVPs(), saved = useSavedEvents();
  const load = useCallback(async (user: string, signal: AbortSignal) => {
    const response = await supabase.rpc('list_community_clubs', { p_top: top, p_offset: page * 20, p_id: id ?? null }).abortSignal(signal);
    if (response.error) throw response.error;
    const clubs = (response.data ?? []) as Club[];
    const values = await summaries('club', clubs.filter(c => !c.deleted_at).map(c => c.id));
    if (!id) return { clubs, values, own: null, members: [] as ClubMember[], count: 0, events: [] as { id: string; title: string }[], moreEvents: false };
    const [own, members, count, events] = await Promise.all([
      supabase.from('club_memberships').select('user_id,role,status').eq('club_id', id).eq('user_id', user).abortSignal(signal).maybeSingle<ClubMember>(),
      supabase.rpc('list_club_members', { p_club: id, p_offset: memberPage * 25 }).abortSignal(signal),
      supabase.rpc('club_member_count', { p_club: id }).abortSignal(signal),
      supabase.from('events').select('id::text,title').eq('club_id', id).eq('pulse_cancelled', false).gte('event_date', new Date().toISOString().slice(0, 10)).order('event_date').order('id').range(eventPage * 25, eventPage * 25 + 25).abortSignal(signal),
    ]);
    for (const result of [own, members, count, events]) if (result.error) throw result.error;
    return { clubs, values, own: own.data, members: (members.data ?? []) as ClubMember[], count: Number(count.data), events: (events.data ?? []).slice(0, 25), moreEvents: (events.data?.length ?? 0) > 25 };
  }, [id, top, page, memberPage, eventPage]);
  const resource = useUserResource(load);
  const refresh = resource.refresh;
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  const data = resource.data, own = data?.own;
  const admin = own?.role === 'admin' && own.status === 'active';
  const manager = own?.status === 'active' && (own.role === 'admin' || own.role === 'officer');
  async function run(operation: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      await resource.mutate(async () => { await operation(); });
      if (!alive.current) return;
      setConfirmation(null); eventResource.refresh(); rsvps.refresh(); saved.refresh();
    } catch (reason) { if (alive.current) setError(reason instanceof Error ? reason.message : 'Unable to update this club.'); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  const membership = (club: string, action: string, user = resource.userId) => communityRpc('manage_club_member', { p_club: club, p_action: action, p_user: user });
  const confirm = (message: string, label: string, action: () => Promise<unknown>) => setConfirmation({ message, label, action });
  const club = id ? data?.clubs[0] : undefined;
  const engagement = (clubId: string) => data?.values.find(v => v.id === clubId);

  // Pinned like the event page's RSVP bar: a pending confirmation, else the membership action.
  const footer = confirmation
    ? <View style={styles.footerStack}>
      <PulseText variant="label">{confirmation.message}</PulseText>
      <View style={styles.buttonRow}>
        <View style={styles.fill}><Button label="Keep current settings" disabled={busy} onPress={() => setConfirmation(null)} /></View>
        <View style={styles.fill}><Button label={confirmation.label} variant="danger" disabled={busy} onPress={() => void run(confirmation.action)} /></View>
      </View>
    </View>
    : club && !club.deleted_at
      ? own
        ? <Button label={own.status === 'pending' ? 'Cancel join request' : 'Leave club'} disabled={busy} onPress={() => own.status === 'pending' ? void run(() => membership(club.id, 'leave')) : confirm('Leave this club? Your RSVPs for its club-only events will be cancelled. Public event RSVPs are kept. The last admin must appoint another admin first.', 'Confirm leave club', () => membership(club.id, 'leave'))} />
        : <Button variant="primary" icon="people" label={club.approval_required ? 'Request to join' : 'Join club'} disabled={busy} onPress={() => void run(() => membership(club.id, 'join'))} />
      : undefined;

  const header = <TitleHeader title={id ? 'Club details' : 'Clubs'} right={<>
    <IconButton icon="refresh" label="Refresh clubs" disabled={busy || resource.loading} onPress={resource.refresh} />
    {!id && <IconButton icon="add" label="Create club" disabled={busy} onPress={() => { setDraft({ ...emptyClub }); setEditing(null); }} />}
  </>} />;

  return <Screen header={header} onRefresh={resource.refresh} refreshing={resource.loading} footer={footer}><View style={styles.content}>
    <InlineMessage error text={error || resource.error} />
    {draft && (!editing || admin) && <ClubForm draft={draft} editing={!!editing} busy={busy} onChange={setDraft} onCancel={() => setDraft(null)}
      onSave={() => void run(async () => { const clubId = await communityRpc<string>('save_club', { p_draft: draft, p_id: editing }); if (alive.current) { setDraft(null); if (!editing) router.push({ pathname: '/clubs', params: { id: clubId } }); } })} />}
    {resource.loading && !data && <LoadingState label="Loading clubs" />}
    {data && !data.clubs.length && <EmptyState title={id ? 'This club is unavailable' : 'No clubs found'} message={id ? undefined : 'Create the first club for your campus.'} />}

    {!id && data && <>
      <SegmentedControl label="Sort clubs" options={['az', 'top'] as const} value={top ? 'top' : 'az'} formatLabel={value => value === 'top' ? 'Top rated' : 'A–Z'} onChange={value => { setTop(value === 'top'); setPage(0); }} />
      {data.clubs.map(item => <ClubCard key={item.id} club={item} engagement={engagement(item.id)} onVote={resource.refresh} />)}
      {(page > 0 || data.clubs.length >= 20) && <View style={styles.pager}>
        <Button compact label="Previous clubs" disabled={busy || page === 0} onPress={() => setPage(v => v - 1)} />
        <PulseText variant="label" tone="muted">Page {page + 1}</PulseText>
        <Button compact label="Next clubs" disabled={busy || data.clubs.length < 20} onPress={() => setPage(v => v + 1)} />
      </View>}
    </>}

    {club && data && <>
      {!!club.image_url && <Image source={{ uri: club.image_url }} accessibilityLabel={`${club.name} image`} contentFit="cover" style={styles.hero} />}
      <View style={{ gap: PulseSpacing.xs }}>
        <View style={styles.badgeRow}>
          <PulseText variant="label" tone="accent">{club.category}</PulseText>
          {!!club.deleted_at && <View style={styles.dangerBadge}><PulseText variant="caption" tone="danger">Deleted</PulseText></View>}
          {own && <View style={styles.roleBadge}><PulseText variant="caption" tone="accent">{own.status === 'pending' ? 'Request pending' : capitalize(own.role)}</PulseText></View>}
        </View>
        <PulseText variant="display" accessibilityRole="header">{club.name}</PulseText>
        <PulseText variant="body" tone="muted">{club.description}</PulseText>
      </View>
      {engagement(club.id) && <VoteButtons kind="club" value={engagement(club.id)!} onChange={resource.refresh} />}
      <InfoCard>
        <InfoRow icon="attendees" title={`${data.count} members`} detail={club.approval_required ? 'Approval required to join' : 'Open membership'} />
        <InfoRow icon="pin" title={club.meeting_location || 'Not provided'} detail="Meeting location" />
        <InfoRow icon="account" title={club.contact || 'Not provided'} detail="Contact" />
        <InfoRow icon="globe" title={club.website || 'Not provided'} detail="Website" />
      </InfoCard>

      <Section title="Upcoming events">
        {data.events.length ? <InfoCard>
          {data.events.map(event => <InfoRow key={event.id} icon="date" title={event.title} href={{ pathname: '/event', params: { id: event.id } }} />)}
        </InfoCard> : <InlineMessage text="No upcoming events." />}
        {(eventPage > 0 || data.moreEvents) && <View style={styles.pager}>
          <Button compact label="Previous events" disabled={busy || eventPage === 0} onPress={() => setEventPage(v => v - 1)} />
          <Button compact label="Next events" disabled={busy || !data.moreEvents} onPress={() => setEventPage(v => v + 1)} />
        </View>}
      </Section>

      {!club.deleted_at && <>
        {manager && <Section title="Organizer tools">
          <Button icon="calendarAdd" label="Create club event" disabled={busy} onPress={() => setEventDraft({ ...defaultEventDraft(), visibility: 'public' })} />
          {eventDraft && <Card>
            <PulseText variant="heading">New club event</PulseText>
            <EventFormFields draft={eventDraft} busy={busy} change={changes => setEventDraft({ ...eventDraft, ...changes })} />
            <ClubEventVisibility value={eventDraft.visibility} disabled={busy} onChange={visibility => setEventDraft({ ...eventDraft, visibility })} />
            <Button variant="primary" label="Publish club event" disabled={busy} onPress={() => void run(async () => { const errors = validateNewEventDraft(eventDraft); if (errors.length) throw new Error(errors.join('\n')); const eventId = await communityRpc<string>('create_club_event', { p_club: club.id, p_draft: eventRow(eventDraft) }); if (alive.current) { setEventDraft(null); router.push({ pathname: '/event', params: { id: eventId } }); } })} />
            <Button variant="ghost" label="Cancel event draft" disabled={busy} onPress={() => setEventDraft(null)} />
          </Card>}
          {admin && <>
            <Button icon="edit" label="Edit club" disabled={busy} onPress={() => { setDraft(club); setEditing(club.id); }} />
            <OrganizerComposer club={club.id} />
            <ClubToolsPanel label="Event restrictions"><ClubRestrictions club={club.id} members={data.members} /></ClubToolsPanel>
          </>}
        </Section>}

        {own?.status === 'active' && <Section title="Members">
          <InfoCard>
            {data.members.map(member => <View key={member.user_id}>
              <InfoRow icon="account" title={member.display_name || 'Club member'} detail={`${capitalize(member.role)} · ${member.status}`} href={{ pathname: '/student-profile', params: { id: member.user_id } }} />
              {admin && <View style={styles.memberActions}>
                {member.status === 'pending' ? <>
                  <Button compact variant="primary" label="Approve member" disabled={busy} onPress={() => void run(() => membership(club.id, 'approve', member.user_id))} />
                  <Button compact label="Reject request" disabled={busy} onPress={() => confirm('Reject this join request?', 'Confirm rejection', () => membership(club.id, 'reject', member.user_id))} />
                </> : <>
                  {(['member', 'officer', 'admin'] as ClubRole[]).filter(role => role !== member.role).map(role => <Button compact key={role} label={`Set role: ${role}`} disabled={busy} onPress={() => confirm(`Change ${member.display_name || 'this member'} to ${role}?`, 'Confirm role change', () => communityRpc('set_club_member_role', { p_club: club.id, p_user: member.user_id, p_role: role }))} />)}
                  <Button compact variant="danger" label="Remove member" disabled={busy} onPress={() => confirm('Remove this member? Their RSVPs for club-only events will be cancelled.', 'Confirm member removal', () => membership(club.id, 'remove', member.user_id))} />
                </>}
              </View>}
            </View>)}
          </InfoCard>
          {(memberPage > 0 || data.members.length >= 25) && <View style={styles.pager}>
            <Button compact label="Previous members" disabled={busy || memberPage === 0} onPress={() => setMemberPage(v => v - 1)} />
            <Button compact label="Next members" disabled={busy || data.members.length < 25} onPress={() => setMemberPage(v => v + 1)} />
          </View>}
        </Section>}

        <View style={{ gap: PulseSpacing.sm }}>
          <ClubToolsPanel label="Ratings and reviews"><ClubReviews club={club.id} canReview={own?.status === 'active'} /></ClubToolsPanel>
          <ClubToolsPanel label="Report club"><ClubTextAction label="Reason for reporting" limit={1000} submit={body => communityRpc('report_club', { p_club: club.id, p_reason: body })} /></ClubToolsPanel>
        </View>
        {admin && <Button variant="danger" icon="trash" label="Delete club" disabled={busy} onPress={() => confirm('Delete this club and cancel its future events? Existing discussions are retained subject to event access rules.', 'Confirm club deletion', () => communityRpc('delete_club', { p_club: club.id }))} />}
      </>}
    </>}
  </View></Screen>;
}

// A list card in the same family as the event feed card: image or icon tile, category, name, blurb.
function ClubCard({ club, engagement, onVote }: { club: Club; engagement?: Engagement; onVote: () => void }) {
  const name = club.deleted_at ? `${club.name} (deleted club)` : club.name;
  return <View style={styles.card}>
    <PreviewLink href={{ pathname: '/clubs', params: { id: club.id } }} label={name} style={styles.cardLink}>
      {club.image_url
        ? <Image source={{ uri: club.image_url }} accessibilityLabel={`${club.name} image`} contentFit="cover" style={styles.thumb} />
        : <View style={[styles.thumb, styles.thumbIcon]}><PulseIcon name="people" color={C.accent} /></View>}
      <View style={styles.fill}>
        <PulseText variant="label" tone="accent">{club.category}</PulseText>
        <PulseText variant="heading" numberOfLines={1}>{name}</PulseText>
        <PulseText variant="label" tone="muted" numberOfLines={2}>{club.description}</PulseText>
      </View>
      <PulseIcon name="next" size={18} />
    </PreviewLink>
    {engagement && <View style={styles.cardFooter}><VoteButtons kind="club" value={engagement} onChange={onVote} /></View>}
  </View>;
}

function ClubForm({ draft, editing, busy, onChange, onSave, onCancel }: { draft: ClubDraft; editing: boolean; busy: boolean; onChange: (draft: ClubDraft) => void; onSave: () => void; onCancel: () => void }) {
  return <Card>
    <PulseText variant="title" accessibilityRole="header">{editing ? 'Edit club' : 'Create club'}</PulseText>
    {clubFields.map(([field, label]) => <ProfileField key={field} label={label} value={draft[field]} editable={!busy} multiline={field === 'description'} maxLength={field === 'description' ? 4000 : field === 'name' ? 100 : 500} onChangeText={value => onChange({ ...draft, [field]: value })} />)}
    <PulseText variant="caption" tone="muted">Website and optional image URL must use HTTPS.</PulseText>
    <PulseText variant="label">Joining</PulseText>
    <SegmentedControl label="Joining" options={['open', 'approval'] as const} value={draft.approval_required ? 'approval' : 'open'} formatLabel={value => value === 'open' ? 'Open' : 'Admin approval'} onChange={value => onChange({ ...draft, approval_required: value === 'approval' })} />
    <Button variant="primary" label="Save club" disabled={busy || !draft.name.trim() || !draft.description.trim()} onPress={onSave} />
    <Button variant="ghost" label="Cancel editing" disabled={busy} onPress={onCancel} />
  </Card>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: PulseSpacing.lg, gap: PulseSpacing.lg, paddingBottom: PulseSpacing.xxl },
  hero: { width: '100%', height: 180, borderRadius: PulseRadius.lg, backgroundColor: C.surfaceRaised },
  badgeRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: PulseSpacing.sm },
  dangerBadge: { paddingHorizontal: PulseSpacing.sm, paddingVertical: 2, borderRadius: PulseRadius.sm, borderWidth: 1, borderColor: C.danger },
  roleBadge: { paddingHorizontal: PulseSpacing.sm, paddingVertical: 2, borderRadius: PulseRadius.sm, borderWidth: 1, borderColor: C.accent },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: PulseSpacing.sm },
  memberActions: { flexDirection: 'row', flexWrap: 'wrap', gap: PulseSpacing.sm, paddingLeft: 36 + PulseSpacing.md, paddingBottom: PulseSpacing.sm },
  footerStack: { gap: PulseSpacing.sm },
  buttonRow: { flexDirection: 'row', gap: PulseSpacing.sm },
  card: { borderRadius: PulseRadius.lg, overflow: 'hidden', backgroundColor: C.surface, borderWidth: 1, borderColor: C.border },
  cardLink: { padding: PulseSpacing.md, flexDirection: 'row', alignItems: 'center', gap: PulseSpacing.md },
  cardFooter: { paddingHorizontal: PulseSpacing.md, paddingVertical: PulseSpacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  thumb: { width: 56, height: 56, borderRadius: PulseRadius.md, backgroundColor: C.surfaceRaised },
  thumbIcon: { alignItems: 'center', justifyContent: 'center' },
});
