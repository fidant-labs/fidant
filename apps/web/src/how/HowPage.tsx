import { cn } from "cn";
import { buttonVariants } from "#components/ui/button";
import { CliDocs } from "../cli/CliDocs.tsx";
import { useI18n } from "../i18n/I18n.tsx";
import { technicalText } from "../i18n/texts.ts";
import { SlackDocs } from "../slack/SlackDocs.tsx";
import { display, Link, SECRET_HREF } from "../ui.tsx";
import { DocsLayout } from "./DocsLayout.tsx";
import { Drawing, DrawnSection, Paragraphs, Terms, useRevealDrawings } from "./Drawing.tsx";
import { DETAILS, type DetailPage, DOC_PAGE, howStep, STEPS, type Step } from "./step-list.ts";
import { Detail, detailHeadings, FullText } from "./steps.tsx";

const link = "rounded-sm font-medium underline underline-offset-4";

/** /how, one of its docs pages, or one step of /how with its technical detail when the path names one. */
export function HowPage({ path }: { path: string }) {
  const page = DOC_PAGE.exec(path)?.[1];
  if (page === "use") {
    return <UsePage />;
  }
  if (page === "slack") {
    return <SlackDocs />;
  }
  if (page === "cli") {
    return <CliDocs />;
  }
  if (page === "overview") {
    return <Overview />;
  }
  const detail = DETAILS.find(({ slug }) => slug === page);
  if (detail) {
    return <DetailsPage key={detail.slug} page={detail} />;
  }
  const step = howStep(path);
  return step ? <StepPage key={step.slug} step={step} /> : <IntroPage />;
}

/** /how: what Fidant is, in a few plain sentences, for someone who has just heard of it. */
function IntroPage() {
  const { intro } = technicalText(useI18n().lang).how;
  return (
    <DocsLayout href="/how" headings={intro.sections}>
      <h1 class={`${display} max-w-3xl text-[2.6rem] leading-[1.05] sm:text-[4rem]`}>
        {intro.title}
      </h1>
      <p class="mt-6 max-w-2xl text-[1.15rem] text-muted-foreground">{intro.lede}</p>
      <p class="mt-8 flex flex-wrap gap-3">
        <Link href="/send/file" class={cn(buttonVariants({ size: "lg" }), "h-12 px-6 text-base")}>
          {intro.send}
        </Link>
        <Link
          href={SECRET_HREF}
          class={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-12 px-6 text-base")}
        >
          {intro.secret}
        </Link>
      </p>
      {intro.sections.map(({ id, heading, body }) => (
        <DrawnSection key={id} id={id} heading={heading}>
          <Paragraphs body={body} />
        </DrawnSection>
      ))}
    </DocsLayout>
  );
}

/** A Details page: the full technical text of sections whose step pages give only a short answer. */
function DetailsPage({ page }: { page: DetailPage }) {
  const { lang } = useI18n();
  const { sections, how } = technicalText(lang);
  const { title, lede } = how.detailPages[page.slug];
  const content = useRevealDrawings();
  return (
    <DocsLayout
      href={`/how/${page.slug}`}
      headings={page.sections.map(({ section }) => ({
        id: section,
        heading: sections[section].heading,
      }))}
      contentRef={content}
    >
      <h1 class={`${display} max-w-3xl text-[2.4rem] leading-[1.05] sm:text-[3.2rem]`}>{title}</h1>
      <p class="mt-6 max-w-2xl text-[1.1rem] text-muted-foreground">{lede}</p>
      {page.sections.map(({ section, art }) => (
        <DrawnSection key={section} id={section} art={art} heading={sections[section].heading}>
          <FullText section={sections[section]} />
        </DrawnSection>
      ))}
    </DocsLayout>
  );
}

/** /how/use: the short version, for someone who just wants to send something. */
function UsePage() {
  const { use } = technicalText(useI18n().lang).how;
  return (
    <DocsLayout href="/how/use" headings={use.sections}>
      <h1 class={`${display} max-w-3xl text-[2.6rem] leading-[1.05] sm:text-[3.4rem]`}>
        {use.title}
      </h1>
      <p class="mt-6 max-w-2xl text-[1.15rem] text-muted-foreground">{use.lede}</p>
      {use.sections.map(({ id, heading, body }) => (
        <DrawnSection key={id} id={id} heading={heading}>
          <Paragraphs body={body} />
        </DrawnSection>
      ))}
    </DocsLayout>
  );
}

function Overview() {
  const h = technicalText(useI18n().lang).how;
  const content = useRevealDrawings();

  return (
    <DocsLayout
      href="/how/overview"
      headings={STEPS.map(({ id }) => ({ id, heading: h.sections[id].heading }))}
      contentRef={content}
    >
      <h1 class={`${display} max-w-3xl text-[2.6rem] leading-[1.05] sm:text-[4rem]`}>{h.title}</h1>
      <p class="mt-6 max-w-2xl text-[1.15rem] text-muted-foreground">{h.lede}</p>
      {STEPS.map(({ id, slug, art }) => {
        const { heading, body } = h.sections[id];
        return (
          <DrawnSection key={id} id={id} art={art} heading={heading}>
            <Paragraphs body={body} />
            <p class="mb-0">
              <Link href={`/how/${slug}`} class={link}>
                {h.readMore}
                <span class="sr-only">: {heading}</span>
              </Link>
            </p>
          </DrawnSection>
        );
      })}
      <div class="mt-12 border-t border-border pt-12">
        <p class="mt-0 max-w-2xl text-muted-foreground">{h.more}</p>
        <p class="mb-0">
          <Link href="/privacy" class={link}>
            {h.moreLink}
          </Link>
        </p>
      </div>
    </DocsLayout>
  );
}

/** One step: the step from /how, then its technical detail. */
function StepPage({ step }: { step: Step }) {
  const { lang } = useI18n();
  const how = technicalText(lang).how;
  const { heading, body } = how.sections[step.id];
  const content = useRevealDrawings();

  return (
    <DocsLayout
      href={`/how/${step.slug}`}
      headings={detailHeadings(step, technicalText(lang), lang)}
      contentRef={content}
    >
      <section
        aria-labelledby="step-heading"
        class="sm:grid sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-center sm:gap-x-8 md:grid-cols-[minmax(0,1fr)_15rem] md:gap-x-12"
      >
        <Drawing id={step.art} />
        <div>
          <h1
            id="step-heading"
            class={`${display} max-w-3xl text-[2.4rem] leading-[1.05] sm:text-[3.2rem]`}
          >
            {heading}
          </h1>
          {body.map((paragraph) => (
            <p key={paragraph} class="max-w-2xl text-[1.1rem] text-muted-foreground">
              <Terms text={paragraph} />
            </p>
          ))}
        </div>
      </section>
      <Detail step={step} />
      {"more" in step && (
        <p class="mt-12 border-t border-border pt-8 text-[1.05rem]">
          {step.more.map((slug) => (
            <Link key={slug} href={`/how/${slug}`} class={`${link} mr-6 inline-block`}>
              {how.readMoreIn(how.detailPages[slug].title)}
            </Link>
          ))}
        </p>
      )}
    </DocsLayout>
  );
}
