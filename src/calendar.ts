// The days of a calendar: events and photos on them.
//
// A calendar's page of days has one month grid (`page_month_item`). An event or a photo on a day is an item of its own,
// as large as the day's cell, right after the grid in the list. Events stand on the bottom of the cell, one on another.
import { calendarPage, fillSlot, inOrder, type Focus, type Item, type Page, type Photo, type Project } from './book.js';
import { fitText, readText, type FontMetrics, type TextStyle } from './text.js';

const GRID = 'page_month_item';
export const DAY_PHOTO = 'page_month_photo_item';
export const DAY_EVENT = 'page_event_text_item';
export const onDay = (item: Item): boolean => item.type === DAY_PHOTO || item.type === DAY_EVENT;

/** The line of weekday names above the days, in page units. */
export const WEEKDAYS_HEIGHT = 0.04;
/** Kept free at the top of a cell for the number of the day. */
const NUMBER_HEIGHT = 0.03;
/** What the editor adds below the text of an event. */
const EVENT_PADDING = 0.01;
/** The editor's look for an event. */
const EVENT_STYLE: TextStyle = { family: 'Futura', weight: 400, italic: false, size: 10, color: '#000000', lineHeight: 1.14, align: 'left' };

/** A holiday, or an event the user saved. */
export interface CalendarEvent {
  id: number;
  name: string;
  date: string;
  repeat_annually: boolean;
}

/** An event on the day it has in one calendar. */
export interface DatedEvent {
  id: number;
  name: string;
  date: string;
}

/** The days of a month and the cells they are in. */
export function daysOf(year: number, month: number) {
  const before = new Date(Date.UTC(year, month - 1)).getUTCDay();
  return Array.from({ length: new Date(Date.UTC(year, month, 0)).getUTCDate() }, (_, i) => ({ day: i + 1, column: (before + i) % 7, row: Math.floor((before + i) / 7) }));
}

/** A box without a border or a shadow. */
export const plainStyle = (fill_color: number, fill_alpha: number) => ({
  border_alpha: 0, border_color: 0, border_thickness: 0, fill_alpha, fill_color, transparency_alpha: 1, drop_shadow_alpha: 0, drop_shadow_angle: 0,
  drop_shadow_blur_x: 0, drop_shadow_blur_y: 0, drop_shadow_color: 0, drop_shadow_strength: 0.75, drop_shadow_distance: 0, shape: { id: 1 },
});

/** The grid the editor puts on a page of days that has none. */
function newGrid({ intended_product: { width, height } }: Project, year: number, month: number): Item {
  const top = Math.round(width) >= 14 ? 14 / 11 : 1; // the margins are in inches
  const [side, bottom, unit] = [0.5625, 0.75, Math.min(width, height)];
  const font = { color: 0, size: 10, bold: false, italicize: false, underline: false, alignment: 'l', font: 'Century Gothic' };
  return {
    id: null, client_id: '', type: GRID, rel_x: 0, rel_y: (top - bottom) / 2 / unit, rel_width: (width - 2 * side) / unit, rel_height: (height - top - bottom) / unit, rotation: 0,
    overflow: false, related_item_id: null, related_item_client_id: null, month, year, number_font_style: font, weekday_font_style: { ...font, bold: true }, type_id: null, style: plainStyle(0, 0),
  };
}

/** The pages of days, first month first. `month` is written as 2027-03. */
export const monthsOf = (project: Project): Array<{ month: string; page: Page; grid: Item }> =>
  inOrder(project.pages).flatMap((page) => {
    const at = calendarPage(page.position);
    if (!at?.days) return [];
    const grid = page.content_items.find((i) => i.type === GRID) ?? newGrid(project, at.year, at.month);
    return [{ month: `${at.year}-${String(at.month).padStart(2, '0')}`, page, grid }];
  });

/** The page of a date and the cell it is in. */
function dayIn(project: Project, date: string) {
  const found = monthsOf(project).find(({ month }) => date.startsWith(`${month}-`));
  if (!found) return undefined;
  const { page, grid } = found;
  const at = daysOf(Number(date.slice(0, 4)), Number(date.slice(5, 7))).find(({ day }) => day === Number(date.slice(8)));
  if (!at) return undefined;
  const [width, height] = [grid.rel_width / 7, (grid.rel_height - WEEKDAYS_HEIGHT) / 6];
  const left = grid.rel_x - grid.rel_width / 2 + at.column * width;
  const bottom = grid.rel_y - grid.rel_height / 2 + WEEKDAYS_HEIGHT + (at.row + 1) * height;
  return { page, cell: { x: left + width / 2, bottom, width, height } };
}
type Cell = NonNullable<ReturnType<typeof dayIn>>['cell'];

/** The date an event has in this calendar, if it has one. A yearly event takes the calendar's year. */
export function dateIn(project: Project, event: Omit<CalendarEvent, 'id'>): string | undefined {
  const month = event.repeat_annually ? monthsOf(project).find((m) => m.month.slice(5) === event.date.slice(5, 7))?.month : event.date.slice(0, 7);
  const date = `${month}${event.date.slice(7)}`;
  return dayIn(project, date) && date;
}

export const eventsOn = (page: Page): DatedEvent[] =>
  page.content_items.filter((i) => i.type === DAY_EVENT).map((i) => ({ id: i.event_id!, date: i.date!, name: readText(i.text_document!.doc) }));
export const dayPhotosOn = (page: Page) =>
  page.content_items.filter((i) => i.type === DAY_PHOTO).map((i) => ({ date: i.start_date!, photo_id: i.photo!.id }));

/** The editor puts what is on the days right after the grid, photos first. */
function arrange(items: Item[]): Item[] {
  const own = items.filter((i) => !onDay(i));
  const at = own.findIndex((i) => i.type === GRID) + 1 || own.length;
  return [...own.slice(0, at), ...items.filter((i) => i.type === DAY_PHOTO), ...items.filter((i) => i.type === DAY_EVENT), ...own.slice(at)];
}

/** What to save for some pages: their items in order, where one without an id is new, and changes to items they had. */
export interface DayEdit {
  lists: Map<Page, Item[]>;
  changes: Map<Item, object>;
}

// A date is saved in this form and read back as 2027-03-17.
const asSaved = (date: string): string => new Date(date).toUTCString();

const newDayItem = (type: string, cell: Cell, height: number, bottom: number, fill: number): Item => ({
  id: null, client_id: '', type, rel_x: cell.x, rel_y: bottom - height / 2, rel_width: cell.width, rel_height: height, rotation: 0, overflow: false,
  related_item_id: null, related_item_client_id: null,
  style: { ...plainStyle(0xffffff, fill), border_alpha: 1 },
});

/** The year of a page in the texts that Mixbook fills in, which all have the year of the first month. */
function rightYear(doc: string, first: string, year: string): string {
  // Only the last two digits can differ. They may be spaced out.
  const old = new RegExp(`${first[2]}( ?)${first[3]}(?! ?\\d)`);
  return doc.replace(/(<s [^>]*variable="[^"]*calendarMonth[^"]*(?:%23|#)y[^>]*>)([^<]*)/g, (_, open: string, text: string) => open + text.replace(old, `${year[2]}$1${year[3]}`));
}

/**
 * Mixbook makes a calendar with no grid on some pages of days and with the wrong year after New Year, and its editor
 * puts that right when it opens it. This adds the same to a save, and nothing when there is nothing to put right.
 */
export function finishCalendar(project: Project, edit: Partial<DayEdit>): DayEdit {
  const [lists, changes] = [new Map(edit.lists), new Map(edit.changes)];
  const months = monthsOf(project);
  for (const { page, grid } of months) {
    if (grid.id === null) lists.set(page, arrange([...(lists.get(page) ?? page.content_items), grid]));
  }
  for (const page of project.pages) {
    const year = calendarPage(page.position)?.year;
    if (!year || !months[0]) continue;
    for (const item of page.content_items) {
      const text = item.text_document;
      const doc = text && rightYear(text.doc, months[0].month, String(year));
      // The digits take the places that the old ones had.
      if (doc && doc !== text.doc && !changes.has(item)) changes.set(item, { text_document: { ...text, doc } });
    }
  }
  return { lists, changes };
}

/** Put events on their days, above the ones that are there. `tooLong` is told of one that does not fit, and must throw. */
export async function addEvents(project: Project, events: DatedEvent[], measure: (style: TextStyle, text: string) => Promise<FontMetrics>, tooLong: (event: DatedEvent) => never): Promise<DayEdit> {
  const lists = new Map<Page, Item[]>();
  for (const event of events) {
    const { page, cell } = dayIn(project, event.date)!;
    const items = lists.get(page) ?? page.content_items;
    const used = items.filter((i) => i.type === DAY_EVENT && (i.date === event.date || i.date === asSaved(event.date))).reduce((sum, i) => sum + i.rel_height, 0);
    const font = await measure(EVENT_STYLE, event.name);
    let fitted;
    try {
      fitted = fitText(event.name, EVENT_STYLE, font, { width: cell.width, height: cell.height - NUMBER_HEIGHT - EVENT_PADDING - used });
    } catch {
      return tooLong(event);
    }
    const item = newDayItem(DAY_EVENT, cell, fitted.height + EVENT_PADDING, cell.bottom - used, 0.5);
    lists.set(page, arrange([...items, { ...item, event_id: event.id, date: asSaved(event.date), text_document: fitted.document }]));
  }
  return { lists, changes: new Map() };
}

/** Take events off their days and let the ones above them down. */
export function removeEvents(project: Project, ids: Set<number>): DayEdit {
  const edit: DayEdit = { lists: new Map(), changes: new Map() };
  const gone = (i: Item) => i.type === DAY_EVENT && ids.has(i.event_id!);
  for (const page of project.pages.filter((p) => p.content_items.some(gone))) {
    const kept = page.content_items.filter((i) => !gone(i));
    edit.lists.set(page, kept);
    for (const date of new Set(page.content_items.filter(gone).map((i) => i.date!))) {
      let { bottom } = dayIn(project, date)!.cell;
      for (const item of kept.filter((i) => i.type === DAY_EVENT && i.date === date)) {
        // Sent with the event it was read with, it is a server error.
        edit.changes.set(item, { rel_y: bottom - item.rel_height / 2, event: undefined });
        bottom -= item.rel_height;
      }
    }
  }
  return edit;
}

/** Put a photo on a day in place of the one it has, or with null only take that one off. */
export function setDayPhoto(project: Project, date: string, photo: Photo | null, focus?: Focus): DayEdit {
  const { page, cell } = dayIn(project, date)!;
  const items = page.content_items.filter((i) => !(i.type === DAY_PHOTO && i.start_date === date));
  if (photo) {
    const slot = newDayItem(DAY_PHOTO, cell, cell.height, cell.bottom, 0);
    items.push({
      ...slot, ...fillSlot(slot, photo, focus), photo: { id: photo.id }, start_date: asSaved(date), is_flipped: false, border_radius: 0,
      effects: [{ color_matrix: '', saturation: 1, luminance: 1, contrast: 1, color: 0, tint_percentage: 0 }],
    });
  }
  // The editor shows the light strip behind a name only on a photo.
  const names = items.filter((i) => i.type === DAY_EVENT && i.date === date);
  const changes = new Map(names.map((i) => [i, { style: { ...i.style, fill_alpha: photo ? 0.5 : 0 }, event: undefined }]));
  return { lists: new Map([[page, arrange(items)]]), changes };
}
