// The technical detail of each /how step in step-list.ts: the reader's version of
// docs/how-fidant-works.md, split over the pages at /how/<slug>.
// Keep every sentence true of what the code does today.

import { Fragment } from "preact";
import type { Technical } from "../i18n/en.ts";
import { useI18n } from "../i18n/I18n.tsx";
import type { Section } from "../i18n/site-en.ts";
import { technicalText } from "../i18n/texts.ts";
import { SectionLink } from "../ui.tsx";
import { type ArtId, Drawing, DrawnSection, Heading, Paragraphs, Terms } from "./Drawing.tsx";
import { type Block, detailOf, type Step } from "./step-list.ts";
import { TraceExplorer } from "./TraceExplorer.tsx";

type Modes = Technical["modes"];

/**
 * A table that never scrolls sideways: from md up its columns share the width, below md each row
 * becomes a card with the column's name above each value. The first column holds the row headers.
 */
function Table({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: readonly string[];
  rows: ReadonlyArray<readonly string[]>;
}) {
  return (
    <table class="mt-6 w-full border-collapse text-left text-[0.92rem] md:table-fixed">
      <caption class="sr-only">{caption}</caption>
      <thead class="max-md:sr-only">
        <tr class="border-b-2 border-foreground">
          {columns.map((column, i) => (
            <th
              key={column}
              scope="col"
              class={`py-2 pr-4 align-bottom font-semibold ${i === 0 && columns.length > 2 ? "md:w-[22%]" : ""}`}
            >
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([head, ...cells]) => (
          <tr key={head} class="border-b border-border align-top max-md:block max-md:py-4">
            <th scope="row" class="py-3 pr-4 font-semibold max-md:block max-md:py-0">
              {head}
            </th>
            {cells.map((cell, i) => (
              <td
                key={i}
                data-label={columns[i + 1]}
                class="py-3 pr-4 max-md:block max-md:py-0 max-md:pt-2 max-md:before:block max-md:before:text-[0.8rem] max-md:before:font-semibold max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]"
              >
                <Terms text={cell} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ModeCards({ group, cards }: { group: keyof Modes; cards: ReadonlyArray<ArtId> }) {
  const { heading, items } = technicalText(useI18n().lang).modes[group];
  // STEPS checks that every card names an item of its group.
  const text: Partial<Record<ArtId, { heading: string; body: string }>> = items;
  return (
    <DrawnSection id={`modes-${cards[0]}`} heading={heading}>
      <div class="mt-6 grid gap-6 sm:grid-cols-2">
        {cards.map((card) => (
          <div key={card} class="rounded-lg border border-border p-5">
            <div class="mb-4 flex h-40 items-center justify-center [&>svg]:mb-0">
              <Drawing id={card} />
            </div>
            <h3 class="m-0 mb-2 text-[1.05rem] font-bold">{text[card]?.heading}</h3>
            <p class="mb-0 text-[0.95rem]">
              <Terms text={text[card]?.body ?? ""} />
            </p>
          </div>
        ))}
      </div>
    </DrawnSection>
  );
}

/** Paragraphs where a frame's name ("INIT: ...") becomes a bold term above its explanation. */
function Frames({ body }: { body: readonly string[] }) {
  const terms = body.map((paragraph) => /^([A-Z]+(?: [a-z]+ [A-Z]+)?): (.+)$/.exec(paragraph));
  return (
    <>
      <Paragraphs body={body.filter((_, i) => !terms[i])} />
      <dl class="max-w-2xl">
        {terms.map(
          (term) =>
            term && (
              <div key={term[1]} class="mt-4">
                <dt class="font-bold">{term[1]}</dt>
                <dd class="m-0">
                  <Terms
                    text={(term[2] ?? "").charAt(0).toUpperCase() + (term[2] ?? "").slice(1)}
                  />
                </dd>
              </div>
            ),
        )}
      </dl>
    </>
  );
}

/** The id and heading of each section that Detail renders for a step, in page order, for the menu. */
export function detailHeadings(
  step: Step,
  technical: Technical,
): ReadonlyArray<{ id: string; heading: string }> {
  return step.detail.flatMap((block: Block) => {
    if ("modes" in block) {
      return [{ id: `modes-${block.cards[0]}`, heading: technical.modes[block.modes].heading }];
    }
    if ("explorer" in block) {
      return [{ id: "explorer", heading: technical.explorer.heading }];
    }
    if ("glossary" in block) {
      return Object.entries(technical.glossary).map(([id, [term]]) => ({
        id,
        heading: term ?? id,
      }));
    }
    if ("table" in block) {
      return [{ id: block.table, heading: technical[block.table].heading }];
    }
    return [{ id: block.section, heading: technical.sections[block.section].heading }];
  });
}

/** A section's full text, with its sub-headings where it has them. */
export function FullText({
  section: { body, link, subheads, items },
  frames = false,
}: {
  section: Section;
  frames?: boolean;
}) {
  return (
    <>
      {items && (
        <ul class="max-w-2xl list-disc pl-6 [&>li]:my-1.5">
          {items.map((item) => (
            <li key={item}>
              <Terms text={item} />
            </li>
          ))}
        </ul>
      )}
      {frames ? (
        <Frames body={body} />
      ) : subheads ? (
        body.map((paragraph, i) => (
          <Fragment key={paragraph}>
            {subheads[i] && <h3 class="mt-6 mb-0 text-[1.05rem] font-bold">{subheads[i]}</h3>}
            <p class="max-w-2xl">
              <Terms text={paragraph} />
            </p>
          </Fragment>
        ))
      ) : (
        <Paragraphs body={body} />
      )}
      {link && <SectionLink link={link} />}
    </>
  );
}

/**
 * A section on a step page: its short answer and a link to where the rest is (its Details page,
 * or `brief`), or, for a section with no short answer yet, all of it.
 */
function StepSection({
  id,
  section,
  frames,
  brief,
}: {
  id: keyof Technical["sections"];
  section: Section;
  frames: boolean;
  brief: readonly [string, string] | undefined;
}) {
  const { t } = useI18n();
  const detail = detailOf(id);
  if (!section.short) {
    return <FullText section={section} frames={frames} />;
  }
  const more: readonly [string, string] | undefined =
    brief ??
    (detail && [t.how.moreIn(t.how.detailPages[detail.slug].title), `/how/${detail.slug}#${id}`]);
  return (
    <>
      <Paragraphs body={section.short} />
      {more && <SectionLink link={more} />}
    </>
  );
}

/** The technical sections that explain one /how step. */
export function Detail({ step }: { step: Step }) {
  const { t, lang } = useI18n();
  const technical = technicalText(lang);
  const { sections } = technical;
  return step.detail.map((block: Block) => {
    if ("modes" in block) {
      return <ModeCards key={`modes-${block.cards[0]}`} group={block.modes} cards={block.cards} />;
    }
    if ("explorer" in block) {
      return <TraceExplorer key="explorer" />;
    }
    if ("glossary" in block) {
      return Object.entries(technical.glossary).map(([id, [term, body]]) => (
        <section key={id} id={id} aria-labelledby={`${id}-heading`} class="mt-8 scroll-mt-20">
          <Heading id={id} class="m-0 mb-1 text-[1.15rem] font-bold">
            {term}
          </Heading>
          <p class="mt-0 max-w-2xl">
            <Terms text={body ?? ""} skip={id} />
          </p>
        </section>
      ));
    }
    if ("table" in block) {
      const table = technical[block.table];
      return (
        <DrawnSection key={block.table} id={block.table} heading={table.heading}>
          <Paragraphs body={table.body} />
          <Table caption={table.heading} columns={table.columns} rows={table.rows} />
        </DrawnSection>
      );
    }
    const section: Section = sections[block.section];
    return (
      <DrawnSection
        key={block.section}
        id={block.section}
        art={block.art}
        heading={section.heading}
      >
        <StepSection
          id={block.section}
          section={section}
          frames={block.section === "frames"}
          brief={"brief" in block && block.brief ? t[block.brief].docsLink : undefined}
        />
      </DrawnSection>
    );
  });
}
