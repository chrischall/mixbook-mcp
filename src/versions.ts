// Pages as they were before a tool rebuilt them, so that the rebuild can be undone.
//
// Mixbook keeps no old versions. They are kept in a file for each project, in the same folder as the sign-in.
import { randomUUID } from 'node:crypto';
import { createFileStatePersistence, reportCacheWriteFailure, resolveStateFile } from '@chrischall/mcp-utils/session';
import { pageName, type Page, type Project } from './book.js';

export interface Version {
  id: number;
  saved: string;
  /** The tool that was about to change the pages. */
  before: string;
  template: number;
  /** These were all the pages, so a page that is not among them was added later. */
  whole: boolean;
  pages: Page[];
}

const MOST = 10;
const report = reportCacheWriteFailure('mixbook-mcp', { what: 'the old pages', consequence: 'forget what could be undone' });

const fileOf = (projectId: number) =>
  createFileStatePersistence<Version[]>({
    filePath: resolveStateFile({ subdir: '.mixbook-mcp/undo', fileName: `${projectId}.json` }),
    validate: (raw) => (Array.isArray(raw) ? (raw as Version[]) : null),
  });

export class Versions {
  /** Only what could not be written to its file. */
  private readonly held = new Map<number, Version[]>();

  /** Oldest first. */
  list(projectId: number): Version[] {
    return this.held.get(projectId) ?? fileOf(projectId).load() ?? [];
  }

  /** Keep some pages of a project as they are now. Returns the id to undo with. */
  add(project: Project, pages: Page[], before: string): number {
    const old = this.list(project.id);
    const id = (old.at(-1)?.id ?? 0) + 1;
    const all = [...old, { id, saved: new Date().toISOString(), before, template: project.template.id, whole: pages.length === project.pages.length, pages }].slice(-MOST);
    try {
      fileOf(project.id).save(all);
      this.held.delete(project.id);
    } catch (err) {
      report(err);
      this.held.set(project.id, all);
    }
    return id;
  }
}

export const describeVersion = ({ id, saved, before, pages }: Version) => ({ version_id: id, saved, before, pages: pages.map((p) => pageName(p.position)) });

/** Old pages, ready to be saved as new items. The two halves of a picture find each other by new ids. */
export function asNew(pages: Page[]): Page[] {
  const items = pages.flatMap((p) => p.content_items);
  const ids = new Map(items.map((i) => [i.id, randomUUID()]));
  return pages.map((p) => ({
    ...p,
    content_items: p.content_items.map((i) => ({ ...i, client_id: ids.get(i.id)!, related_item_id: null, related_item_client_id: ids.get(i.related_item_id ?? null) ?? null })),
  }));
}
