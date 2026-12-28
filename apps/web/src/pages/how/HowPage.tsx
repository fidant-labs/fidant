import { buttonVariants } from "#components/ui/button";
import { Link, TextLink } from "../../components/Link.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { technicalText } from "../../i18n/texts.ts";
import { cn } from "../../lib/cn.ts";
import { SECRET_HREF } from "../../lib/routes.ts";
import { CliDocs } from "./CliDocs.tsx";
import { DocsLayout } from "./DocsLayout.tsx";
import { Drawing, DrawnSection, Paragraphs, Terms, useRevealDrawings } from "./Drawing.tsx";
import { GUIDE_ART } from "./guide-art.ts";
import { SlackDocs } from "./SlackDocs.tsx";
import { DETAILS, type DetailPage, DOC_PAGE, howStep, STEPS, type Step } from "./step-list.ts";
import { Detail, detailHeadings } from "./steps.tsx";

/** /how, one of its docs pages, or one step of /how with its technical detail when the path names one. */
export function HowPage({ path }: { path: string }) {
  const page = DOC_PAGE.exec(path)?.[1];
  if (page === "send" || page === "request") {
    return <GuidePage key={page} page={page} />;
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
  const content = useRevealDrawings();
  return (
    <DocsLayout href="/how" headings={intro.sections} contentRef={content}>
      <h1 class="font-display-title max-w-3xl text-[2.6rem] leading-[1.05] sm:text-[4rem]">
        {intro.title}
      </h1>
      <p class="mt-6 max-w-2xl text-[1.15rem] text-muted-foreground">{intro.lede}</p>
      <p class="mt-8 flex flex-wrap gap-3">
        <Link href="/send" class={cn(buttonVariants({ size: "lg" }))}>
          {intro.send}
        </Link>
        <Link href={SECRET_HREF} class={cn(buttonVariants({ variant: "outline", size: "lg" }))}>
          {intro.secret}
        </Link>
      </p>
      {intro.sections.map(({ id, heading, body }) => (
        <DrawnSection key={id} id={id} art={GUIDE_ART.intro[id]} heading={heading}>
          <Paragraphs body={body} />
        </DrawnSection>
      ))}
    </DocsLayout>
  );
}

/** A Details page: the full technical text of sections whose step pages give only a short answer. */
function DetailsPage({ page }: { page: DetailPage }) {
  const { lang } = useI18n();
  const technical = technicalText(lang);
  const { title, lede } = technical.how.detailPages[page.slug];
  const content = useRevealDrawings();
  return (
    <DocsLayout
      href={`/how/${page.slug}`}
      headings={detailHeadings(page.detail, technical, lang)}
      contentRef={content}
    >
      <h1 class="font-display-title max-w-3xl text-[2.4rem] leading-[1.05] sm:text-[3.2rem]">
        {title}
      </h1>
      <p class="mt-6 max-w-2xl text-[1.1rem] text-muted-foreground">{lede}</p>
      <Detail blocks={page.detail} />
    </DocsLayout>
  );
}

/**
 * /how/send and /how/request: the short versions, for someone who just wants to send something
 * or ask someone for a file. The request guide links its page, the template link's format and
 * the Details page with the rest.
 */
function GuidePage({ page }: { page: "send" | "request" }) {
  const how = technicalText(useI18n().lang).how;
  const guide = how[page];
  const content = useRevealDrawings();
  return (
    <DocsLayout href={`/how/${page}`} headings={guide.sections} contentRef={content}>
      <h1 class="font-display-title max-w-3xl text-[2.6rem] leading-[1.05] sm:text-[3.4rem]">
        {guide.title}
      </h1>
      <p class="mt-6 max-w-2xl text-[1.15rem] text-muted-foreground">{guide.lede}</p>
      {"cta" in guide && (
        <p class="mt-8">
          <Link href="/request" class={cn(buttonVariants({ size: "lg" }))}>
            {guide.cta}
          </Link>
        </p>
      )}
      {guide.sections.map(({ id, heading, body }) => (
        <DrawnSection key={id} id={id} art={GUIDE_ART[page][id]} heading={heading}>
          <Paragraphs body={body} />
          {/* A new tab, which Link leaves to the browser: in place it would show the not-found page for a file. */}
          {id === "reuse" && "templateFormat" in guide && (
            <p class="max-w-2xl">
              {guide.templateFormat}{" "}
              <TextLink href="/request-template.txt" target="_blank" rel="noopener">
                /request-template.txt
              </TextLink>
              .
            </p>
          )}
        </DrawnSection>
      ))}
      {page === "request" && (
        <p class="mt-12 border-t border-border pt-8 text-[1.05rem]">
          <TextLink href="/how/recipients#request">
            {how.readMoreIn(how.detailPages.recipients.title)}
          </TextLink>
        </p>
      )}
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
      <h1 class="font-display-title max-w-3xl text-[2.6rem] leading-[1.05] sm:text-[4rem]">
        {h.title}
      </h1>
      <p class="mt-6 max-w-2xl text-[1.15rem] text-muted-foreground">{h.lede}</p>
      {STEPS.map(({ id, slug, art }) => {
        const { heading, body } = h.sections[id];
        return (
          <DrawnSection key={id} id={id} art={art} heading={heading}>
            <Paragraphs body={body} />
            <p class="mb-0">
              <TextLink href={`/how/${slug}`}>
                {h.readMore}
                <span class="sr-only">: {heading}</span>
              </TextLink>
            </p>
          </DrawnSection>
        );
      })}
      <div class="mt-12 border-t border-border pt-12">
        <p class="mt-0 max-w-2xl text-muted-foreground">{h.more}</p>
        <p class="mb-0">
          <TextLink href="/privacy">{h.moreLink}</TextLink>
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
      headings={detailHeadings(step.detail, technicalText(lang), lang)}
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
            class="font-display-title max-w-3xl text-[2.4rem] leading-[1.05] sm:text-[3.2rem]"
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
      <Detail blocks={step.detail} />
      {"more" in step && (
        <p class="mt-12 border-t border-border pt-8 text-[1.05rem]">
          {step.more.map((slug) => (
            <TextLink key={slug} href={`/how/${slug}`} class="mr-6 inline-block">
              {how.readMoreIn(how.detailPages[slug].title)}
            </TextLink>
          ))}
        </p>
      )}
    </DocsLayout>
  );
}
