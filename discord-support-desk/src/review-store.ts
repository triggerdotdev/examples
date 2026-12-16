import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";

export interface ReviewDraft {
  title: string;
  body: string;
}

export interface ReviewIssue {
  number: number;
  url: string;
}

export type ReviewDecision = "approved" | "rejected" | "expired";

export interface ReviewRecord {
  id: string;
  draft: ReviewDraft;
  destination?: string;
  status: "pending" | ReviewDecision | "filed";
  writeAttempted: boolean;
  issue?: ReviewIssue;
  messageId?: string;
  reviewerId?: string;
}

export function openSupportDatabase(path = resolve(process.env.RELAY_FINCH_REVIEW_DB?.trim() || ".relay-finch/reviews.sqlite")) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  return new DatabaseSync(path, { timeout: 5_000 });
}

function readReview(row: Record<string, SQLOutputValue> | undefined): ReviewRecord | undefined {
  if (!row) return;

  const review: ReviewRecord = {
    id: row.id as string,
    draft: JSON.parse(row.draft_json as string) as ReviewDraft,
    status: row.status as ReviewRecord["status"],
    writeAttempted: row.write_attempted === 1,
  };
  if (typeof row.message_id === "string") review.messageId = row.message_id;
  if (typeof row.destination === "string") review.destination = row.destination;
  if (typeof row.reviewer_id === "string") review.reviewerId = row.reviewer_id;
  if (typeof row.issue_number === "number" && typeof row.issue_url === "string") {
    review.issue = { number: row.issue_number, url: row.issue_url };
  }
  return review;
}

export class ReviewStore {
  readonly #db: DatabaseSync;

  constructor(path?: string) {
    this.#db = openSupportDatabase(path);
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS reviews (
        id TEXT PRIMARY KEY NOT NULL,
        draft_json TEXT NOT NULL CHECK (json_valid(draft_json)),
        destination TEXT,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'filed')),
        write_attempted INTEGER NOT NULL DEFAULT 0 CHECK (write_attempted IN (0, 1)),
        message_id TEXT,
        reviewer_id TEXT,
        issue_number INTEGER CHECK (issue_number > 0),
        issue_url TEXT,
        CHECK (
          (status = 'filed' AND issue_number IS NOT NULL AND issue_url IS NOT NULL) OR
          (status <> 'filed' AND issue_number IS NULL AND issue_url IS NULL)
        ),
        CHECK (write_attempted = 0 OR status IN ('approved', 'filed'))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS review_filing_times (
        review_id TEXT PRIMARY KEY REFERENCES reviews(id),
        filed_at_ms INTEGER NOT NULL
      ) STRICT
    `);
  }

  create(id: string, draft: ReviewDraft, destination?: string): ReviewRecord {
    if (!id.trim() || !draft.title.trim() || !draft.body.trim()) {
      throw new Error("A review needs an ID, title and body.");
    }
    const draftJson = JSON.stringify({ title: draft.title, body: draft.body });
    this.#db.prepare("INSERT INTO reviews (id, draft_json, destination) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING")
      .run(id, draftJson, destination ?? null);

    const review = this.get(id);
    if (!review || review.destination !== destination || review.draft.title !== draft.title || review.draft.body !== draft.body) {
      throw new Error("This review ID already belongs to a different draft.");
    }
    return review;
  }

  get(id: string): ReviewRecord | undefined {
    return readReview(this.#db.prepare("SELECT * FROM reviews WHERE id = ?").get(id));
  }

  listForDigest(guildId: string, channelId: string) {
    return this.#db.prepare(`
      SELECT r.id, r.status, r.issue_number, r.issue_url, f.filed_at_ms,
        json_extract(r.destination, '$[0]') AS mode,
        json_extract(r.draft_json, '$.title') AS title
      FROM reviews r LEFT JOIN review_filing_times f ON f.review_id = r.id
      WHERE CASE WHEN json_valid(r.destination) THEN
        json_extract(r.destination, '$[1]') = ? AND json_extract(r.destination, '$[2]') = ?
      ELSE 0 END
      ORDER BY length(r.id) DESC, r.id DESC
    `).all(guildId, channelId) as Array<{
      id: string;
      status: ReviewRecord["status"];
      title: string;
      mode: string;
      issue_number: number | null;
      issue_url: string | null;
      filed_at_ms: number | null;
    }>;
  }

  decide(id: string, decision: ReviewDecision, reviewerId?: string): ReviewRecord | undefined {
    // Leaving the previous status in the WHERE clause lets competing workers safely share the file.
    const row = this.#db.prepare(`
      UPDATE reviews SET status = ?, reviewer_id = ?
      WHERE id = ? AND status = 'pending'
      RETURNING *
    `).get(decision, reviewerId ?? null, id);
    return readReview(row) ?? this.get(id);
  }

  recordMessage(id: string, messageId: string): ReviewRecord | undefined {
    const row = this.#db.prepare(`
      UPDATE reviews SET message_id = ?
      WHERE id = ? AND message_id IS NULL
      RETURNING *
    `).get(messageId, id);
    const review = readReview(row) ?? this.get(id);
    if (review?.messageId !== undefined && review.messageId !== messageId) {
      throw new Error("This review already has a different Discord message ID.");
    }
    return review;
  }

  reserveIssueWrite(id: string): boolean {
    const result = this.#db.prepare(`
      UPDATE reviews SET write_attempted = 1
      WHERE id = ? AND status = 'approved' AND write_attempted = 0
    `).run(id);
    return result.changes === 1;
  }

  markFiled(id: string, issue: ReviewIssue, filedAt = Date.now()): ReviewRecord | undefined {
    if (!Number.isSafeInteger(issue.number) || issue.number < 1 || !issue.url.trim()) {
      throw new Error("The filed issue needs a valid number and URL.");
    }
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.#db.prepare(`
        UPDATE reviews SET status = 'filed', issue_number = ?, issue_url = ?
        WHERE id = ? AND status = 'approved'
        RETURNING *
      `).get(issue.number, issue.url, id);
      const review = readReview(row) ?? this.get(id);
      if (review?.issue && (review.issue.number !== issue.number || review.issue.url !== issue.url)) {
        throw new Error("This review already has a different filed issue.");
      }
      if (row) {
        this.#db.prepare("INSERT INTO review_filing_times (review_id, filed_at_ms) VALUES (?, ?)").run(id, filedAt);
      }
      this.#db.exec("COMMIT");
      return review;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.#db.close();
  }
}
