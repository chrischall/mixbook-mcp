import { beforeEach, describe, expect, it } from 'vitest';
import { parseToolResult, textOf, type TestHarness } from '@chrischall/mcp-utils/test';
import { json, makeProject, monthItem, page, photoItem, startTools, textItem, type FakeMixbook } from './_mixbook.js';

const PRODUCT = { id: 700, marketing_name: 'Wall', width: 11, height: 8.5, effective_aspect_ratio: 11 / 8.5 };
const MARCH = -3272;
const calendar = () =>
  makeProject({
    intended_product: PRODUCT,
    // March 2027, its picture, January 2028, and February 2028, which Mixbook numbers the same way.
    pages: [page(-1, [photoItem(9, null)]), page(MARCH, [monthItem(1), photoItem(2, null)]), page(-3271, [photoItem(3, null)]), page(-6272, [monthItem(4, { month: 6 })]), page(-1282, [monthItem(5, { month: 1, year: 2028 })]), page(-2282, [monthItem(6, { month: 2, year: 2028 })])],
  });

let h: TestHarness;
let fake: FakeMixbook;
beforeEach(async () => {
  ({ h, fake } = await startTools());
  fake.projects.set(11, calendar());
  return () => h.close();
});
const run = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
  const result = await h.callTool(name, { project_id: 11, ...args });
  return result.isError ? { error: textOf(result) } : parseToolResult(result);
};
const on = (position: number) => fake.projects.get(11)!.pages.find((p) => p.position === position)!.content_items;
const saves = () => fake.calls.filter((c) => c.method === 'PUT');

describe('starting a calendar', () => {
  it('takes the first month', async () => {
    fake.made[700] = { intended_product: PRODUCT, pages: calendar().pages };
    await h.callTool('mixbook_create_project', { product_id: 700, template_id: 951, title: 'Year', starting_month: '2027-03' });
    expect(fake.to('CreateProject')[0]!.body.variables).toMatchObject({ startingMonthYear: 'March 2027' });
  });
  it('finishes what Mixbook leaves to its editor: the grid of the last months and their year', async () => {
    const variable = (formatting: string, text: string, id: number) => {
      const blob = encodeURIComponent(JSON.stringify({ variable: 'calendarMonth', formatting }));
      return textItem(id, text, { text_document: { doc: `<p text-align="left"><s font-size="13" variable="${blob}">${text}</s></p>`, flow: [] } });
    };
    const texts = (id: number) => [variable('%(wf)(#m)', 'January', id), variable('%(nf)(#y)', '2027', id + 1), variable('%(nW)(#y)', '2 0 2 7', id + 2), textItem(id + 3, 'Since 2027')];
    fake.made[700] = { intended_product: PRODUCT, pages: [page(-1, [variable('%(n)(#y)', '2027', 30)]), page(MARCH, [...texts(31), monthItem(1)]), page(-1281, [variable('%(nf)(#y)', '2027', 51)]), page(-1282, texts(41))] };
    expect((await h.callTool('mixbook_create_project', { product_id: 700, template_id: 951, title: 'Year' })).isError).toBeFalsy();
    const pages = fake.projects.get(12)!.pages;
    const read = (position: number) => pages.find((p) => p.position === position)!.content_items.map((i) => i.text_document?.doc.replace(/<[^>]+>/g, '') ?? i.type);
    expect(read(-1)).toEqual(['2027']);
    expect(read(MARCH)).toEqual(['January', '2027', '2 0 2 7', 'Since 2027', 'page_month_item']);
    expect(read(-1282)).toEqual(['January', '2028', '2 0 2 8', 'Since 2027', 'page_month_item']);
    expect(read(-1281)).toEqual(['2028']);
    // The size that the editor gives it on an 11 x 8.5 page, seen live.
    expect(pages.find((p) => p.position === -1282)!.content_items[4]).toMatchObject({
      month: 1, year: 2028, rel_x: 0, rel_y: expect.closeTo(0.0147059, 6), rel_width: expect.closeTo(1.16176, 4), rel_height: expect.closeTo(0.794118, 5), number_font_style: { font: 'Century Gothic', size: 10 },
    });
    expect(saves()).toHaveLength(1);
  });
  it('gives a calendar from elsewhere its missing grid with the first change', async () => {
    fake.projects.set(11, { ...calendar(), intended_product: { ...PRODUCT, width: 14, height: 11 }, pages: [page(MARCH, [textItem(1, 'March')])] });
    expect(await run('mixbook_list_events')).toMatchObject({ first_month: '2027-03', last_month: '2027-03' });
    expect(saves()).toEqual([]);
    await run('mixbook_add_events', { event_ids: [12] });
    expect(on(MARCH).map((i) => i.type)).toEqual(['page_text_item', 'page_month_item', 'page_event_text_item']);
    expect(on(MARCH)[1]!.rel_height).toBeCloseTo((11 - 14 / 11 - 0.75) / 11);
  });
  it('refuses one for anything else', async () => {
    expect(textOf(await h.callTool('mixbook_create_project', { product_id: 67, template_id: 300, title: 'T', starting_month: '2027-03' }))).toMatch(/only a calendar has a starting_month/);
    expect(fake.to('CreateProject')).toEqual([]);
  });
});

describe('mixbook_list_events', () => {
  it('gives the date each has in this calendar, and names the ones that have none', async () => {
    fake.events.push({ id: 901, name: 'Leap party', date: '2024-02-29', repeat_annually: true }, { id: 902, name: 'Reunion', date: '2031-03-01', repeat_annually: false }, { id: 903, name: 'Not a leap', date: '2024-06-31', repeat_annually: true });
    await run('mixbook_add_events', { event_ids: [12] });
    expect(await run('mixbook_list_events')).toEqual({
      project_id: '11',
      first_month: '2027-03',
      last_month: '2028-02',
      holidays: [{ event_id: 12, date: '2027-03-17', name: 'Spring Day', on_calendar: true }, { event_id: 1, date: '2028-01-01', name: "New Year's Day" }],
      your_events: [{ event_id: 900, date: '2027-06-12', name: 'Our Anniversary' }, { event_id: 901, date: '2028-02-29', name: 'Leap party' }],
      no_date_in_this_calendar: ['Martin Luther King, Jr. Day', 'Reunion', 'Not a leap'],
    });
    expect(fake.to('/holidays/')[0]!.path).toBe('/api/events/holidays/2027/3');
  });
  it('leaves the names out when every event has a date', async () => {
    fake.holidays = [];
    expect(await run('mixbook_list_events')).not.toHaveProperty('no_date_in_this_calendar');
  });
  it('is for calendars', async () => {
    fake.projects.set(11, makeProject());
    expect((await run('mixbook_list_events')).error).toMatch(/not a calendar with a page of days/);
  });
});

describe('mixbook_add_events', () => {
  it('puts events at the foot of their day, the second above the first', async () => {
    expect(await run('mixbook_add_events', { event_ids: [12, '900'] })).toEqual({
      project_id: '11',
      added: [{ event_id: 12, date: '2027-03-17', name: 'Spring Day' }, { event_id: 900, date: '2027-06-12', name: 'Our Anniversary' }],
    });
    const [month, event, slot] = on(MARCH);
    expect([month!.id, slot!.id]).toEqual([1, 2]);
    // March 17, 2027 is a Wednesday in the third row.
    expect(event).toMatchObject({ type: 'page_event_text_item', event_id: 12, date: '2027-03-17', rel_x: expect.closeTo(0), rel_width: expect.closeTo(0.1), style: { fill_alpha: 0.5, shape: { id: 1 } } });
    expect(event!.text_document!.doc).toContain('Spring Day');
    expect(event!.rel_y + event!.rel_height / 2).toBeCloseTo(0.02);
    const sent = saves()[0]!.body.project.pages.find((p: any) => p.position === MARCH);
    expect(sent.content_items[0]).toEqual({ id: 1, client_id: 'm1', type: 'page_month_item' });
    expect(sent.content_items[1]).toMatchObject({ date: 'Wed, 17 Mar 2027 00:00:00 GMT', creator: { id: 1 } });
    expect(sent.content_items[1]).not.toHaveProperty('id');

    await run('mixbook_add_events', { new_events: [{ date: '2027-03-17', name: 'Party' }] });
    const [, first, second] = on(MARCH);
    expect(first!.event_id).toBe(12);
    expect(second!.rel_y + second!.rel_height / 2).toBeCloseTo(first!.rel_y - first!.rel_height / 2);
  });

  it('saves a new event on the account once, and adds nothing twice', async () => {
    const party = { new_events: [{ date: '2027-03-05', name: ' Party ', every_year: false }] };
    expect(await run('mixbook_add_events', party)).toMatchObject({ added: [{ event_id: 901, date: '2027-03-05', name: 'Party' }] });
    expect(fake.to('/api/events').find((c) => c.method === 'POST')!.query).toEqual({ 'event[name]': 'Party', 'event[start_time]': 'Fri, 05 Mar 2027 00:00:00 GMT', 'event[repeat_annually]': 'false' });
    const before = saves().length;
    expect(await run('mixbook_add_events', party)).toEqual({ project_id: '11', added: [], already_there: [{ event_id: 901, date: '2027-03-05', name: 'Party' }] });
    expect(await run('mixbook_add_events', { event_ids: [901, 901] })).toMatchObject({ added: [] });
    expect(fake.events).toHaveLength(2);
    expect(saves()).toHaveLength(before);
  });

  it('changes nothing, on the calendar or the account, when one of them cannot be added', async () => {
    const error = async (args: object) => (await run('mixbook_add_events', { ...args })).error;
    const fine = { date: '2027-03-05', name: 'Party' };
    expect(await error({})).toMatch(/event_ids or new_events/);
    expect(await error({ event_ids: [7] })).toMatch(/no event 7/);
    expect(await error({ event_ids: [2], new_events: [fine] })).toMatch(/"Martin Luther King, Jr. Day" has no date in this calendar[\s\S]*new_events/);
    expect(await error({ new_events: [fine, { date: '2027-07-04', name: 'Trip' }] })).toMatch(/"Trip" has no date/);
    expect(await error({ new_events: [{ date: '2027-03-32', name: 'Trip' }] })).toMatch(/date/);
    expect(await error({ new_events: [fine, { date: '2027-03-06', name: 'An event with a name that is far too long for the small box of one day' }] })).toMatch(/does not fit on 2027-03-06/);
    expect(fake.events).toHaveLength(1);
    expect(saves()).toEqual([]);
  });
});

describe('mixbook_remove_events', () => {
  it('takes events off the calendar, closes the gap, and leaves the account alone', async () => {
    await run('mixbook_add_events', { event_ids: [12], new_events: [{ date: '2027-03-17', name: 'Party' }, { date: '2027-03-18', name: 'Trip' }] });
    expect(await run('mixbook_remove_events', { event_ids: [12] })).toEqual({ project_id: '11', removed: [{ event_id: 12, date: '2027-03-17', name: 'Spring Day' }] });
    const [, party] = on(MARCH);
    expect(party).toMatchObject({ event_id: 901, date: '2027-03-17' });
    expect(party!.rel_y + party!.rel_height / 2).toBeCloseTo(0.02);
    expect(fake.events).toHaveLength(3);
    expect((await run('mixbook_remove_events', { event_ids: [12] })).error).toMatch(/not on this calendar: 12/);
  });
});

describe('mixbook_set_events_yearly', () => {
  it('turns the repeat on and off and keeps the name and date', async () => {
    fake.events.push({ id: 901, name: "Ann's Birthday", date: '2027-03-11', repeat_annually: false });
    expect(await run('mixbook_set_events_yearly', { event_ids: [900, 901], every_year: true })).toEqual({
      every_year: true,
      changed: [{ event_id: 901, date: '2027-03-11', name: "Ann's Birthday" }],
      already_so: [{ event_id: 900, date: '2015-06-12', name: 'Our Anniversary' }],
    });
    expect(saves().map((c) => c.path)).toEqual(['/api/events/901']);
    expect(fake.events[1]).toEqual({ id: 901, name: "Ann's Birthday", date: '2027-03-11', repeat_annually: true });
    expect(await run('mixbook_set_events_yearly', { event_ids: [901], every_year: false })).toMatchObject({ changed: [{ event_id: 901 }] });
    expect(fake.events[1]!.repeat_annually).toBe(false);
  });
  it('changes nothing when one is a holiday or not there', async () => {
    expect((await run('mixbook_set_events_yearly', { event_ids: [900, 12], every_year: false })).error).toMatch(/no saved event 12/);
    expect(saves()).toEqual([]);
  });
});

describe('mixbook_set_day_photo', () => {
  it('puts a photo on a day, under its events, and takes it off again', async () => {
    await run('mixbook_add_events', { event_ids: [12] });
    expect(await run('mixbook_set_day_photo', { date: '2027-03-17', photo_id: 22 })).toEqual({ project_id: '11', date: '2027-03-17', photo_id: 22, previous_photo_id: null });
    expect(on(MARCH).map((i) => i.type)).toEqual(['page_month_item', 'page_month_photo_item', 'page_event_text_item', 'page_photo_item']);
    expect(on(MARCH)[1]).toMatchObject({ start_date: '2027-03-17', photo: { id: 22 }, rel_x: expect.closeTo(0), rel_y: expect.closeTo(-0.03), image_width: expect.closeTo(0.1), image_height: expect.closeTo(0.2) });
    expect(await run('mixbook_get_project')).toMatchObject({
      photos_not_placed: 1, // only 21
      contents: [{}, { page: 'March 2027 picture' }, { page: 'March 2027 days', day_photos: [{ date: '2027-03-17', photo_id: 22 }], events: [{ event_id: 12, date: '2027-03-17', name: 'Spring Day' }] }],
    });
    expect(await run('mixbook_set_day_photo', { date: '2027-03-17', photo_id: 21 })).toMatchObject({ previous_photo_id: 22 });
    expect(await run('mixbook_set_day_photo', { date: '2027-03-17', photo_id: null })).toEqual({ project_id: '11', date: '2027-03-17', photo_id: null, previous_photo_id: 21 });
    expect(on(MARCH).map((i) => i.type)).not.toContain('page_month_photo_item');
  });
  it('shows the light strip behind a name only while there is a photo, as the editor does', async () => {
    await run('mixbook_add_events', { event_ids: [12], new_events: [{ date: '2027-03-18', name: 'Trip' }] });
    const strips = () => on(MARCH).filter((i) => i.type === 'page_event_text_item').map((i) => i.style!.fill_alpha);
    for (const i of on(MARCH)) if (i.type === 'page_event_text_item') Object.assign(i, { style: { ...i.style, fill_alpha: 0 }, event: { id: i.event_id } });
    await run('mixbook_set_day_photo', { date: '2027-03-17', photo_id: 22 });
    expect(strips()).toEqual([0.5, 0]);
    const sent = saves().at(-1)!.body.project.pages.find((p: any) => p.position === MARCH).content_items.find((i: any) => i.event_id === 12);
    expect(sent.event).toBeUndefined(); // with it, Mixbook answers an error
    await run('mixbook_set_day_photo', { date: '2027-03-17', photo_id: null });
    expect(strips()).toEqual([0, 0]);
  });
  it('crops around a point of the photo, never past its edge', async () => {
    const crop = async (args: object) => {
      await run('mixbook_set_day_photo', { date: '2027-03-17', photo_id: 22, ...args });
      const { rel_width: w, rel_height: h, image_width, image_height, image_offset_x: x, image_offset_y: y } = on(MARCH)[1]!;
      return { x: -x! / image_width!, y: -y! / image_height!, w: w / image_width!, h: h / image_height! };
    };
    const whole = await crop({});
    expect(whole.x * 2 + whole.w).toBeCloseTo(1); // centered
    expect(whole.y * 2 + whole.h).toBeCloseTo(1);
    const close = await crop({ focus_x: 0.4, focus_y: 0.6, zoom: 2 });
    expect([close.w, close.h]).toEqual([expect.closeTo(whole.w / 2), expect.closeTo(whole.h / 2)]);
    expect([close.x + close.w / 2, close.y + close.h / 2]).toEqual([expect.closeTo(0.4), expect.closeTo(0.6)]);
    const corner = await crop({ focus_x: 0, focus_y: 1, zoom: 2 });
    expect([corner.x, corner.y + corner.h]).toEqual([expect.closeTo(0), expect.closeTo(1)]);
    expect((await run('mixbook_set_day_photo', { date: '2027-03-17', photo_id: 22, zoom: 0.5 })).error).toBeTruthy();
  });
  it('refuses a day or photo that is not there', async () => {
    expect((await run('mixbook_set_day_photo', { date: '2027-04-01', photo_id: 21 })).error).toMatch(/2027-04-01 is not in this calendar/);
    expect((await run('mixbook_set_day_photo', { date: '2027-03-01', photo_id: 5 })).error).toMatch(/photo 5 is not on this account/);
    expect(saves()).toEqual([]);
  });
});

it('reports a Mixbook failure as it is', async () => {
  fake.on('/holidays/', () => json({}, 500));
  expect((await run('mixbook_list_events')).error).toMatch(/holidays failed \(HTTP 500\)/);
});
