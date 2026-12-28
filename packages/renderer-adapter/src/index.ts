import { visualViewer } from "./visual-viewer";
import type {
  HarborQti3ColorTheme,
  RendererPnpAccommodation,
  RendererSessionControlAccommodation,
} from "@harbor/attempt-protocol";
import { createElement, createRef, render } from "preact";
import {
  QtiAssessmentItemPlayer,
  type QtiAssessmentItemPlayerHandle,
  type QtiAssessmentItemPlayerProps,
} from "@longsightgroup/qti3-player-preact";
import {
  type QtiAttemptStateV1,
  type QtiCatalogSupportResolution,
  type QtiCatalogSupportResolutionOptions,
  type QtiResolvedCatalogReference,
  type QtiResolvedCatalogSupport,
  type QtiTextToSpeechTraversal,
} from "@longsightgroup/qti3-core";
import {
  applyHarborBuiltInsToPlayer,
  stripHarborBuiltInsFromAttemptState,
  stripHarborBuiltInsFromPlayerDetail,
} from "./qti3-builtins-compat";
export {
  mapInteractionRegionsToAnswerMaskChoiceRegions,
  type RendererAnswerMaskChoiceRegion,
} from "./interaction-regions";
export { findHarborRendererInteractionCapabilityGaps } from "./interaction-capabilities";
import { mapInteractionRegionsToAnswerMaskChoiceRegions } from "./interaction-regions";
import type { RendererAnswerMaskChoiceRegion } from "./interaction-regions";
import { createPackageAssetResolvers, type RendererPackageAsset } from "./package-assets";

export {
  resolvePackageAssetReference,
  type PackageAssetReferenceFailure,
  type PackageAssetReferenceResolution,
} from "@harbor/content-model";
export { createPackageAssetResolvers, type RendererPackageAsset } from "./package-assets";
export {
  projectGlossaryCatalogDelivery,
  type GlossaryCatalogDeliveryProjection,
  type GlossaryCatalogMatch,
} from "./glossary-catalog";
export {
  isKeywordTranslationMimeType,
  projectKeywordTranslationCatalogDelivery,
  type KeywordTranslationCatalogFile,
  type KeywordTranslationCatalogMatch,
  type KeywordTranslationCatalogProjection,
} from "./keyword-translation-catalog";
export {
  readFetchedCatalogText,
  resolveHarborCatalogSupportDelivery,
  resolveHarborCatalogSupportEvidenceEntries,
} from "./catalog-delivery-resolution";

export function resolveRendererColorTheme(
  configuration: RendererConfiguration,
): HarborQti3ColorTheme {
  return configuration.pnp.textAppearance?.colorStyle ?? "qti3-player-color-default";
}

export type RendererCatalogSupportResolutionOptions = QtiCatalogSupportResolutionOptions;
export type RendererCatalogSupportResolution = QtiCatalogSupportResolution;
export type RendererCatalogDeliveryResolution = NonNullable<
  ReturnType<QtiAssessmentItemPlayerHandle["getCatalogDeliveryResolution"]>
>;
export type RendererResolvedCatalogReference = QtiResolvedCatalogReference;
export type RendererResolvedCatalogSupport = QtiResolvedCatalogSupport;
export type RendererTextToSpeechTraversal = QtiTextToSpeechTraversal;

type QtiPlayerLoadOptions = NonNullable<QtiAssessmentItemPlayerProps["loadOptions"]>;
type QtiCatalogRequestPolicy = NonNullable<QtiAssessmentItemPlayerProps["catalogRequestPolicy"]>;
export type RendererCatalogRequestEventDetail = Parameters<
  NonNullable<QtiAssessmentItemPlayerProps["onCatalogRequest"]>
>[0] & { readonly returnFocusElement: HTMLElement | null };
type QtiPlayerSessionControl = NonNullable<QtiPlayerLoadOptions["sessionControl"]>;
type QtiScoreAttemptOptions = NonNullable<
  Parameters<QtiAssessmentItemPlayerHandle["scoreAttempt"]>[0]
>;

export interface RendererConfiguration {
  adaptive?: boolean;
  guid: string;
  itemHref: string;
  assets: readonly RendererPackageAsset[];
  catalogRequestPolicy?: QtiCatalogRequestPolicy;
  pnp: RendererPnpAccommodation;
  sessionControl: RendererSessionControlAccommodation;
  keywordEmphasisEnabled?: boolean;
  builtIns?: {
    duration?: number;
    numAttempts?: number;
    completionStatus?: "not_attempted" | "unknown" | "completed" | "incomplete";
  };
  state?: QtiAttemptStateV1;
}

export interface RendererHostHandle {
  loadItemFromXml(xml: string, configuration: RendererConfiguration): void;
  updateBuiltIns(builtIns: NonNullable<RendererConfiguration["builtIns"]>): void;
  endAttempt(target: string): void;
  suspendAttempt(target: string): void;
  snapshotAttempt(target: string): void;
  scoreAttempt(target: string): void;
  clearResponse?(id: string): boolean;
  choiceTools?(): { id: string; label: string; element: Element }[];
  getRenderedText(): string;
  getAnswerMaskChoiceRegions(): RendererAnswerMaskChoiceRegion[];
  getCatalogSupportResolution(
    options?: RendererCatalogSupportResolutionOptions,
  ): RendererCatalogSupportResolution | undefined;
  getCatalogDeliveryResolution(
    options?: RendererCatalogSupportResolutionOptions,
  ): RendererCatalogDeliveryResolution | undefined;
  getTextToSpeechTraversal(): RendererTextToSpeechTraversal | undefined;
  subscribeCatalogRequests(
    listener: (detail: RendererCatalogRequestEventDetail) => void,
  ): () => void;
}

export class QtiRendererHost extends HTMLElement implements RendererHostHandle {
  private readonly canvasElement: HTMLDivElement;
  private readonly statusElement: HTMLParagraphElement;
  private readonly playerRef = createRef<QtiAssessmentItemPlayerHandle>();
  private readonly catalogRequestListeners = new Set<
    (detail: RendererCatalogRequestEventDetail) => void
  >();
  private pendingCommand: "score" | "end" | null = null;
  private connected = false;
  private harborSessionControl: RendererSessionControlAccommodation = {};
  private harborBuiltIns: NonNullable<RendererConfiguration["builtIns"]> = {};

  constructor() {
    super();

    this.canvasElement = document.createElement("div");
    this.canvasElement.className = "renderer-canvas";

    this.statusElement = document.createElement("p");
    this.statusElement.className = "renderer-status";
    this.statusElement.hidden = true;
  }

  connectedCallback(): void {
    if (this.connected) {
      return;
    }

    this.connected = true;
    this.classList.add("renderer-host");
    this.dataset.testid = "renderer-host";
    this.appendChild(this.canvasElement as Node);
    this.appendChild(this.statusElement as Node);
    this.bindEvents();
  }

  private closeViewer?: () => void;
  disconnectedCallback(): void {
    this.closeViewer?.();
    render(null, this.canvasElement);
  }

  set statusMessage(value: string) {
    this.statusElement.textContent = value;
    this.statusElement.hidden = value.trim().length === 0;
  }

  loadItemFromXml(xml: string, configuration: RendererConfiguration): void {
    this.pendingCommand = null;
    this.harborSessionControl = configuration.sessionControl;
    this.harborBuiltIns = configuration.builtIns ?? {};
    applyPresentationConfiguration(this.canvasElement, configuration);
    const assetResolvers = createPackageAssetResolvers({
      itemHref: configuration.itemHref,
      assets: configuration.assets,
    });
    this.closeViewer?.();
    this.renderPlayer(
      configuration.adaptive ? renderReleasedAdaptiveFeedback(xml) : xml,
      buildLoadOptions(configuration, assetResolvers),
      configuration.keywordEmphasisEnabled === true,
      configuration.catalogRequestPolicy,
    );
  }

  updateBuiltIns(builtIns: NonNullable<RendererConfiguration["builtIns"]>): void {
    this.harborBuiltIns = builtIns;
  }

  endAttempt(target: string): void {
    this.pendingCommand = "end";
    this.playerHandle.endAttempt(this.buildScoreAttemptOptions(target));
  }

  suspendAttempt(_target: string): void {
    this.playerHandle.suspend();
  }

  /** Capture a resumable checkpoint while the learner continues interacting. */
  snapshotAttempt(_target: string): void {
    const state = this.playerHandle.serialize();
    if (!state) throw new Error("Cannot checkpoint an unloaded QTI item.");
    this.dispatchEvent(
      new CustomEvent("snapshot-attempt-completed", {
        detail: { state: stripHarborBuiltInsFromAttemptState(state) },
      }),
    );
  }

  choiceTools() {
    return (this.playerRef.current?.getInteractionRegions() ?? []).flatMap((r) =>
      r.kind === "choice" &&
      r.interactionType === "choice" &&
      r.responseIdentifier &&
      r.choiceIdentifier
        ? [
            {
              id: JSON.stringify([r.responseIdentifier, r.choiceIdentifier]),
              label: (r.label || r.element.textContent || "").trim(),
              element: r.element,
            },
          ]
        : [],
    );
  }
  clearResponse(id: string) {
    const state = this.playerHandle.serialize();
    if (!state) return false;
    const responses = { ...state.responses };
    delete responses[id];
    const interactionStates = { ...state.interactionStates };
    delete interactionStates[id];
    this.playerHandle.restore({ ...state, responses, interactionStates, validationMessages: [] });
    const current = this.playerHandle.serialize();
    if (!current || current.responses[id] != null) return false;
    this.dispatchEvent(new CustomEvent("response-preview", { detail: current }));
    this.dispatchEvent(new CustomEvent("renderer-interaction-observed"));
    return true;
  }
  scoreAttempt(target: string): void {
    this.pendingCommand = "score";
    this.playerHandle.scoreAttempt(this.buildScoreAttemptOptions(target));
  }

  getRenderedText(): string {
    const selection = globalThis.getSelection?.()?.toString().trim();
    if (selection) {
      return normalizeText(selection);
    }

    return normalizeText(this.canvasElement.innerText ?? "");
  }

  getAnswerMaskChoiceRegions(): RendererAnswerMaskChoiceRegion[] {
    const canvasRect = this.canvasElement.getBoundingClientRect();
    if (!this.playerRef.current) return [];
    return mapInteractionRegionsToAnswerMaskChoiceRegions(
      canvasRect,
      this.playerRef.current.getInteractionRegions(),
    );
  }

  getCatalogSupportResolution(
    options: RendererCatalogSupportResolutionOptions = {},
  ): RendererCatalogSupportResolution | undefined {
    return this.playerRef.current?.getCatalogSupportResolution(options);
  }

  getCatalogDeliveryResolution(
    options: RendererCatalogSupportResolutionOptions = {},
  ): RendererCatalogDeliveryResolution | undefined {
    return this.playerRef.current?.getCatalogDeliveryResolution(options);
  }

  getTextToSpeechTraversal(): RendererTextToSpeechTraversal | undefined {
    return this.playerRef.current?.getTextToSpeechTraversal();
  }

  subscribeCatalogRequests(
    listener: (detail: RendererCatalogRequestEventDetail) => void,
  ): () => void {
    this.catalogRequestListeners.add(listener);
    return () => this.catalogRequestListeners.delete(listener);
  }

  private get playerHandle(): QtiAssessmentItemPlayerHandle {
    if (!this.playerRef.current) {
      throw new Error("QTI assessment item player is not mounted.");
    }
    return this.playerRef.current;
  }

  private renderPlayer(
    xml: string,
    loadOptions: QtiPlayerLoadOptions,
    keywordEmphasisEnabled: boolean,
    catalogRequestPolicy: QtiCatalogRequestPolicy | undefined,
  ): void {
    render(
      createElement(QtiAssessmentItemPlayer, {
        ref: this.playerRef,
        xml,
        loadOptions,
        keywordEmphasisEnabled,
        catalogRequestPolicy,
        onCatalogRequest: (detail) => {
          const eventDetail: RendererCatalogRequestEventDetail = {
            ...detail,
            returnFocusElement:
              document.activeElement instanceof HTMLElement ? document.activeElement : null,
          };
          for (const listener of this.catalogRequestListeners) listener(eventDetail);
        },
        onReady: () => {
          normalizeRenderedMediaObjects(this.canvasElement);
          hideGeneratedChoiceHeadings(this.canvasElement, xml);
          this.closeViewer?.();
          this.closeViewer = visualViewer(this.canvasElement, xml, this.playerHandle, () => {
            this.dispatchEvent(
              new CustomEvent("response-preview", { detail: this.playerHandle.serialize() }),
            );
            this.dispatchEvent(new CustomEvent("renderer-interaction-observed"));
          });
          this.dispatchEvent(new CustomEvent("item-ready"));
        },
        onSuspend: (detail) => {
          this.dispatchEvent(
            new CustomEvent("suspend-attempt-completed", {
              detail: stripHarborBuiltInsFromPlayerDetail(detail),
            }),
          );
        },
        onScore: (detail) => {
          if (this.pendingCommand === "end") {
            return;
          }
          this.pendingCommand = null;
          this.dispatchEvent(
            new CustomEvent("score-attempt-completed", {
              detail: stripHarborBuiltInsFromPlayerDetail(detail),
            }),
          );
        },
        onValidation: (detail) => {
          const command = this.pendingCommand;
          this.pendingCommand = null;
          this.dispatchEvent(
            new CustomEvent(
              command === "end" ? "end-attempt-completed" : "score-attempt-completed",
              { detail: stripHarborBuiltInsFromPlayerDetail(detail) },
            ),
          );
        },
        onEndAttempt: (detail) => {
          this.pendingCommand = null;
          this.dispatchEvent(
            new CustomEvent("end-attempt-completed", {
              detail: stripHarborBuiltInsFromPlayerDetail(detail),
            }),
          );
        },
      }),
      this.canvasElement,
    );
  }

  private bindEvents(): void {
    this.canvasElement.addEventListener(
      "qti-statechange",
      (event) => {
        const state = (event as CustomEvent).detail?.state;
        if (state) this.dispatchEvent(new CustomEvent("response-preview", { detail: state }));
      },
      { capture: true },
    );
    for (const eventName of ["input", "change", "click", "keyup"] as const) {
      this.canvasElement.addEventListener(
        eventName,
        () => this.dispatchEvent(new CustomEvent("renderer-interaction-observed")),
        { capture: true },
      );
    }
  }

  private buildScoreAttemptOptions(target: string): QtiScoreAttemptOptions {
    applyHarborBuiltInsToPlayer(this.playerHandle, this.harborBuiltIns);
    return {
      validateResponses: shouldValidateScoreAttempt(target, this.harborSessionControl),
    };
  }
}

export function defineQtiRendererHost(): void {
  if (!customElements.get("harbor-qti-renderer-host")) {
    customElements.define("harbor-qti-renderer-host", QtiRendererHost);
  }
}

function buildLoadOptions(
  configuration: RendererConfiguration,
  assetResolvers: ReturnType<typeof createPackageAssetResolvers>,
): QtiPlayerLoadOptions {
  const state = configuration.state
    ? stripHarborBuiltInsFromAttemptState(configuration.state)
    : undefined;

  return {
    state,
    status: "interacting",
    sessionControl: readSessionControl(configuration.sessionControl),
    resolveAsset: assetResolvers.resolveAsset,
    resolveStylesheet: assetResolvers.resolveStylesheet,
  };
}

function readSessionControl(value: RendererSessionControlAccommodation): QtiPlayerSessionControl {
  return {
    validateResponses: value.validate_responses !== false,
    showFeedback: value.show_feedback === true,
  };
}

function applyPresentationConfiguration(
  canvasElement: HTMLElement,
  configuration: RendererConfiguration,
): void {
  // Snapshot this live list before removing previous theme classes.
  const previousClasses = Array.from(canvasElement.classList);
  for (const className of previousClasses) {
    if (className.startsWith("qti3-player-color-")) {
      canvasElement.classList.remove(className);
    }
  }

  canvasElement.classList.add(resolveRendererColorTheme(configuration));

  canvasElement.dataset.singleColumn =
    configuration.pnp.layoutSingleColumn === true ? "true" : "false";
}

function shouldValidateScoreAttempt(
  target: string,
  sessionControl: RendererSessionControlAccommodation,
): boolean {
  if (sessionControl.validate_responses === false) {
    return false;
  }

  if (target === "harborSaveDraft") {
    return false;
  }

  if (target === "harborNavigateSelected") {
    return true;
  }

  return sessionControl.allow_skipping === false;
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

// The server already evaluated show/hide and removed unreleased feedback. The
// redacted player has no scoring outcomes with which to evaluate it again.
function renderReleasedAdaptiveFeedback(xml: string): string {
  if (!xml.includes("qti-feedback-")) return xml;
  const source = new DOMParser().parseFromString(xml, "application/xml");
  const body = source.getElementsByTagNameNS("*", "qti-item-body")[0];
  if (!body) return xml;
  for (const [name, tag] of [
    ["qti-feedback-block", "div"],
    ["qti-feedback-inline", "span"],
  ] as const) {
    for (const feedback of Array.from(body.getElementsByTagNameNS(body.namespaceURI, name))) {
      const content = source.createElementNS(body.namespaceURI, tag);
      for (const attr of Array.from(feedback.attributes)) {
        if (!["identifier", "outcome-identifier", "show-hide"].includes(attr.name))
          content.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
      }
      content.classList.add("harbor-adaptive-feedback");
      const identifier = feedback.getAttribute("identifier")?.toUpperCase();
      if (feedback.getAttribute("show-hide") !== "hide" && identifier === "CORRECT") {
        content.classList.add("harbor-adaptive-feedback--correct");
      }
      content.setAttribute("role", "status");
      while (feedback.firstChild) content.appendChild(feedback.firstChild);
      feedback.replaceWith(content);
    }
  }
  return new XMLSerializer().serializeToString(source);
}

// The player uses the same heading for authored prompts and its fallback label.
function hideGeneratedChoiceHeadings(root: HTMLElement, xml: string): void {
  const headings = Array.from(
    root.querySelectorAll<HTMLElement>(".qti3-choice[data-response-identifier] > h3"),
  ).filter((heading) => heading.textContent?.trim() === "Choice");
  if (!headings.length) return;

  const source = new DOMParser().parseFromString(xml, "application/xml");
  const interactions = Array.from(source.getElementsByTagNameNS("*", "qti-choice-interaction"));
  for (const heading of headings) {
    const interaction = interactions.find(
      (element) =>
        element.getAttribute("response-identifier") ===
        heading.parentElement?.dataset.responseIdentifier,
    );
    if (interaction && !interaction.getElementsByTagNameNS("*", "qti-prompt").length) {
      heading.hidden = true;
    }
  }
}

export function normalizeRenderedMediaObjects(root: {
  querySelectorAll(selectors: "object"): NodeListOf<HTMLObjectElement>;
}): void {
  for (const objectElement of root.querySelectorAll("object")) {
    const mediaKind = renderedObjectMediaKind(objectElement);
    const sourceUrl = objectElement.getAttribute("data");
    if (!mediaKind || !sourceUrl) {
      continue;
    }

    const document = objectElement.ownerDocument;
    const mediaElement = document.createElement(mediaKind);
    const sourceElement = document.createElement("source");
    const fallbackText = normalizeText(objectElement.textContent ?? "");
    sourceElement.src = sourceUrl;
    sourceElement.type = objectElement.getAttribute("type") ?? "";
    mediaElement.appendChild(sourceElement);
    copyRenderedMediaAttributes(objectElement, mediaElement);
    if (mediaControlsMode(objectElement) !== "none") {
      mediaElement.controls = true;
    }
    mediaElement.preload = "metadata";
    mediaElement.classList.add("harbor-rendered-media");
    if (!mediaElement.hasAttribute("aria-label") && !mediaElement.hasAttribute("aria-labelledby")) {
      mediaElement.setAttribute("aria-label", fallbackText || "Media");
    }
    if (fallbackText) {
      mediaElement.appendChild(document.createTextNode(fallbackText));
    }
    objectElement.replaceWith(mediaElement);
  }
}

function renderedObjectMediaKind(element: Element): "audio" | "video" | null {
  const type = element.getAttribute("type")?.trim().toLowerCase() ?? "";
  const data = element.getAttribute("data")?.trim().toLowerCase() ?? "";
  if (type.startsWith("audio/") || /\.(aac|flac|m4a|mp3|oga|ogg|opus|wav)(?:[?#].*)?$/.test(data)) {
    return "audio";
  }
  if (type.startsWith("video/") || /\.(m4v|mov|mp4|ogv|webm)(?:[?#].*)?$/.test(data)) {
    return "video";
  }
  return null;
}

function copyRenderedMediaAttributes(source: Element, target: HTMLMediaElement): void {
  for (const { name, value } of source.attributes) {
    const normalizedName = name.toLowerCase();
    if (normalizedName === "data" || normalizedName === "type") {
      continue;
    }
    if (normalizedName === "width" || normalizedName === "height") {
      if (target instanceof HTMLVideoElement) {
        target.setAttribute(name, value);
      }
      continue;
    }
    if (
      normalizedName === "id" ||
      normalizedName === "class" ||
      normalizedName === "title" ||
      normalizedName === "lang" ||
      normalizedName === "dir" ||
      normalizedName.startsWith("aria-") ||
      normalizedName.startsWith("data-")
    ) {
      target.setAttribute(name, value);
    }
  }
}

function mediaControlsMode(element: Element): "full" | "none" {
  const value =
    element.getAttribute("data-qti-media-player-controls") ??
    element.getAttribute("data-media-player-controls");
  return value?.trim().toLowerCase() === "none" ? "none" : "full";
}

declare global {
  interface HTMLElementTagNameMap {
    "harbor-qti-renderer-host": QtiRendererHost;
  }
}
