import type { McpServer } from '@modelcontextprotocol/server';
import { IsoDate, minifiedResult } from '@chrischall/mcp-utils';
import { z } from 'zod';
import type { Project } from '../book.js';
import { addEvents, dateIn, dayPhotosOn, eventsOn, monthsOf, removeEvents, setDayPhoto, type CalendarEvent, type DatedEvent } from '../calendar.js';
import type { MixbookClient } from '../client.js';
import { tidyText } from '../text.js';
import { EDIT, READ, familyMeta, idArg, refuse, saveEdit, withPhoto } from './_shared.js';

const projectId = idArg.describe('The project_id of a calendar.');
const eventIds = z.array(idArg).max(200);
const toSave = ({ name, date, repeat_annually }: Omit<CalendarEvent, 'id'>) => ({ 'event[name]': name, 'event[start_time]': new Date(date).toUTCString(), 'event[repeat_annually]': String(repeat_annually) });
const show = ({ id, date, name }: DatedEvent) => ({ event_id: id, date, name });

async function readCalendar(client: MixbookClient, id: string) {
  const project = await client.project(id);
  const months = monthsOf(project);
  if (months.length === 0) throw refuse('this project is not a calendar with a page of days', 'mixbook_list_projects has the types.');
  return { project, months, placed: months.flatMap(({ page }) => eventsOn(page)) };
}

const ownEvents = async (client: MixbookClient) => (await client.call<{ contents: CalendarEvent[] }>('events', { query: { offset: 0, limit: 2000 } })).contents;

/** Mixbook's holidays in the year from the calendar's first month, and the user's own events. */
async function readEvents(client: MixbookClient, firstMonth: string) {
  const [year, month] = firstMonth.split('-').map(Number) as [number, number];
  const [holidays, own] = await Promise.all([
    client.call<CalendarEvent[]>('holidays', { params: { year, month } }),
    ownEvents(client),
  ]);
  return { holidays, own };
}

const dated = (project: Project, events: CalendarEvent[]): DatedEvent[] =>
  events.flatMap((e) => {
    const date = dateIn(project, e);
    return date ? [{ id: e.id, name: e.name, date }] : [];
  }).sort((a, b) => a.date.localeCompare(b.date));

export function registerCalendarTools(server: McpServer, client: MixbookClient): void {
  server.registerTool(
    'mixbook_list_events',
    {
      description:
        'List the holidays Mixbook knows and the events saved on the account, with the date each has in a calendar and whether it is on it. ' +
        'Mixbook has no coming date for some holidays, which no_date_in_this_calendar names. Read-only.',
      inputSchema: z.object({ project_id: projectId }),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['calendar holidays', 'birthdays on my calendar'] }),
    },
    async ({ project_id }) => {
      const { project, months, placed } = await readCalendar(client, project_id);
      const { holidays, own } = await readEvents(client, months[0]!.month);
      const on = new Set(placed.map((e) => e.id));
      const list = (events: CalendarEvent[]) => dated(project, events).map((e) => ({ ...show(e), ...(on.has(e.id) ? { on_calendar: true } : {}) }));
      const without = [...holidays, ...own].filter((e) => !dateIn(project, e)).map((e) => e.name);
      return minifiedResult({
        project_id,
        first_month: months[0]!.month,
        last_month: months.at(-1)!.month,
        holidays: list(holidays),
        your_events: list(own),
        ...(without.length ? { no_date_in_this_calendar: without } : {}),
      });
    },
  );

  server.registerTool(
    'mixbook_add_events',
    {
      description:
        'Print holidays, birthdays and other events on the days of a calendar. A new event is also saved on the account, as mixbook.com does, and can be ' +
        'deleted from the account only there. Either all of them are added or none. mixbook_remove_events takes them off the calendar.',
      inputSchema: z.object({
        project_id: projectId,
        event_ids: eventIds.default([]).describe('Holidays or saved events, from mixbook_list_events.'),
        new_events: z
          .array(
            z.object({
              date: IsoDate.describe('A date in the calendar, such as 2027-03-17.'),
              name: z.string().trim().min(1).max(100).describe('Printed as it is, for example "Ann\'s birthday". Keep it short: a day is a small box.'),
              every_year: z.boolean().default(true).describe('Also offer it for calendars of other years.'),
            }),
          )
          .max(100)
          .default([]),
      }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['add birthdays to calendar', 'add holidays to calendar'] }),
    },
    async ({ project_id, event_ids, new_events }) => {
      if (event_ids.length + new_events.length === 0) throw refuse('give event_ids or new_events', 'mixbook_list_events has the ids.');
      const { project, months, placed } = await readCalendar(client, project_id);
      const { holidays, own } = await readEvents(client, months[0]!.month);
      const known = [...holidays, ...own];
      const missing = event_ids.filter((id) => !known.some((e) => String(e.id) === id));
      if (missing.length) throw refuse(`there is no event ${missing.join(', ')}`, 'mixbook_list_events has the ids.');

      const dateOf = (event: Omit<CalendarEvent, 'id'>): string => {
        const date = dateIn(project, event);
        if (date) return date;
        throw refuse(`"${event.name}" has no date in this calendar, which runs from ${months[0]!.month} to ${months.at(-1)!.month}`, 'Nothing was added. Find the right date and give it in new_events.');
      };
      const wanted = new Map<CalendarEvent | Omit<CalendarEvent, 'id'>, DatedEvent>();
      for (const id of event_ids) {
        const event = known.find((e) => String(e.id) === id)!;
        wanted.set(event, { id: event.id, name: event.name, date: dateOf(event) });
      }
      for (const { date, name: typed, every_year } of new_events) {
        const event = { name: tidyText(typed).replaceAll('\n', ' '), date, repeat_annually: every_year };
        dateOf({ ...event, repeat_annually: false });
        // One that is saved already is used again, so that a repeated call saves nothing twice.
        const saved = own.find((e) => e.name === event.name && dateIn(project, e) === date);
        wanted.set(saved ?? event, { id: saved?.id ?? 0, name: event.name, date });
      }

      const isThere = (e: DatedEvent) => placed.some((p) => p.id === e.id && p.date === e.date);
      const fresh = [...wanted].filter(([, e]) => !isThere(e));
      const plan = () =>
        addEvents(project, fresh.map(([, e]) => e), (style, text) => client.fonts.metrics(style, text), (e) => {
          throw refuse(`"${e.name}" does not fit on ${e.date}`, 'Shorten it, or put fewer events on that day. Nothing was added.');
        });
      // Planned once before anything is saved, so that one that does not fit changes nothing.
      let edit = await plan();
      const unsaved = fresh.filter(([, e]) => e.id === 0);
      for (const [event, e] of unsaved) {
        e.id = (await client.call<CalendarEvent>('createEvent', { query: toSave(event) })).id;
      }
      if (unsaved.length) edit = await plan();
      if (fresh.length) await saveEdit(client, project, edit);
      const there = [...wanted.values()].filter(isThere);
      return minifiedResult({ project_id, added: fresh.map(([, e]) => show(e)), ...(there.length ? { already_there: there.map(show) } : {}) });
    },
  );

  server.registerTool(
    'mixbook_remove_events',
    {
      description: 'Take events off the days of a calendar. They stay saved on the account, and mixbook_add_events puts them back.',
      inputSchema: z.object({ project_id: projectId, event_ids: eventIds.min(1).describe('From mixbook_get_project or mixbook_list_events.') }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['remove holidays from calendar'] }),
    },
    async ({ project_id, event_ids }) => {
      const { project, placed } = await readCalendar(client, project_id);
      const missing = event_ids.filter((id) => !placed.some((e) => String(e.id) === id));
      if (missing.length) throw refuse(`these events are not on this calendar: ${missing.join(', ')}`, 'Nothing was removed. mixbook_get_project lists the ones that are.');
      const ids = new Set(event_ids.map(Number));
      await saveEdit(client, project, removeEvents(project, ids));
      return minifiedResult({ project_id, removed: placed.filter((e) => ids.has(e.id)).map(show) });
    },
  );

  server.registerTool(
    'mixbook_set_events_yearly',
    {
      description:
        'Make events saved on the account repeat every year, or stop it, which is "Repeat annually" on mixbook.com. A repeating event is also offered for calendars of other years. ' +
        'This changes nothing that is printed on a calendar.',
      inputSchema: z.object({
        event_ids: eventIds.min(1).describe('From your_events in mixbook_list_events. Not holidays.'),
        every_year: z.boolean(),
      }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['repeat birthdays annually'] }),
    },
    async ({ event_ids, every_year }) => {
      const own = await ownEvents(client);
      const missing = event_ids.filter((id) => !own.some((e) => String(e.id) === id));
      if (missing.length) throw refuse(`there is no saved event ${missing.join(', ')}`, 'Nothing was changed. mixbook_list_events has the ids in your_events.');
      const wanted = own.filter((e) => event_ids.includes(String(e.id)));
      const changed = wanted.filter((e) => e.repeat_annually !== every_year);
      for (const event of changed) await client.call('updateEvent', { params: { id: event.id }, query: toSave({ ...event, repeat_annually: every_year }) });
      const same = wanted.filter((e) => !changed.includes(e));
      return minifiedResult({ every_year, changed: changed.map(show), ...(same.length ? { already_so: same.map(show) } : {}) });
    },
  );

  server.registerTool(
    'mixbook_set_day_photo',
    {
      description:
        'Put a photo in the box of one day of a calendar, cropped to fill it, or take it off. The number of the day stays on top of it, and so does the name of an event, on a light strip. ' +
        'The box is small, so for one person in a wider photo, set the focus on the face and zoom in, then check with mixbook_show_pages. A photo that is not in the project yet is added to it. ' +
        'Returns the previous photo, so it can be put back.',
      inputSchema: z.object({
        project_id: projectId,
        date: IsoDate.describe('A date in the calendar, such as 2027-03-17.'),
        photo_id: idArg.nullable().describe('A photo on the account, or null to take the photo off that day.'),
        focus_x: z.number().min(0).max(1).default(0.5).describe('The point of the photo to have in the middle of the box: 0 is its left edge, 1 its right edge.'),
        focus_y: z.number().min(0).max(1).default(0.5).describe('The same from top to bottom: 0 is the top edge.'),
        zoom: z.number().min(1).max(10).default(1).describe('1 shows as much of the photo as fits, 2 half of that.'),
      }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['photo on a birthday'] }),
    },
    async ({ project_id, date, photo_id, focus_x, focus_y, zoom }) => {
      const { project: before, months } = await readCalendar(client, project_id);
      const days = months.find(({ month }) => date.startsWith(month));
      if (!days) throw refuse(`${date} is not in this calendar`, `It runs from ${months[0]!.month} to ${months.at(-1)!.month}.`);
      const { project, photo } = photo_id === null ? { project: before, photo: null } : await withPhoto(client, before, photo_id);
      await saveEdit(client, project, setDayPhoto(project, date, photo, { x: focus_x, y: focus_y, zoom }));
      const previous = dayPhotosOn(days.page).find((p) => p.date === date);
      return minifiedResult({ project_id, date, photo_id: photo?.id ?? null, previous_photo_id: previous?.photo_id ?? null });
    },
  );
}
