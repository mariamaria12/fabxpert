import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { McpToolData } from './mcp-data.service';

type GuideChapter = { id: string; title: string; questions: string[]; text: string };

const CHAPTER_FILE = /^\d+-(.+)\.md$/;

/**
 * The user guide Claude answers "how do I…?" from: one Markdown file per
 * chapter in `assets/guide`, in file-name order. A new question is a new `##`
 * heading in the right file; nothing here has to change.
 */
function readGuide(): GuideChapter[] {
  const folder = join(__dirname, '..', 'assets', 'guide');

  return readdirSync(folder)
    .sort()
    .flatMap((fileName) => {
      const id = CHAPTER_FILE.exec(fileName)?.[1];
      if (!id) {
        return [];
      }
      const text = readFileSync(join(folder, fileName), 'utf8').trim();
      return [
        {
          id,
          title: /^# (.+)$/m.exec(text)?.[1] ?? id,
          questions: [...text.matchAll(/^## (.+)$/gm)].map((match) => match[1]),
          text,
        },
      ];
    });
}

const GUIDE = readGuide();

export const GUIDE_CHAPTER_IDS = GUIDE.map((chapter) => chapter.id);

/** The table of contents, or the full text of the chapters asked for. */
export function describeGuide(chapterIds?: string[]): McpToolData {
  if (!chapterIds) {
    return {
      payload: {
        capitole: GUIDE.map((chapter) => ({
          capitol: chapter.id,
          titlu: chapter.title,
          intrebari: chapter.questions,
        })),
      },
      rowCount: GUIDE.length,
    };
  }

  const chapters = GUIDE.filter((chapter) => chapterIds.includes(chapter.id));
  return {
    payload: {
      capitole: chapters.map((chapter) => ({ capitol: chapter.id, text: chapter.text })),
    },
    rowCount: chapters.length,
  };
}
