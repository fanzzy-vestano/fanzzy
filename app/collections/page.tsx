"use client";
import { browserLocalStorage } from "../../lib/browser-storage";


import { useEffect, useMemo, useState } from "react";
import { countCatalogProductsByCategory, fetchCatalogCategories, fetchCatalogProducts, fetchStoreSetting, inferLegacyCategorySections, subscribeToStoreSetting, type CatalogCategorySection, type CatalogProduct } from "../../lib/supabase/catalog";
import { isGenericLuxuryCategoryName } from "../../lib/catalog-categories";
import { storefrontImageProps } from "../../lib/storefront-images";
import { offlineCategoryImage } from "../../lib/offline-category-image";
import "../globals.css";

const siteBasePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

type Collection = { name: string; count: string; image: string; section: CatalogCategorySection };
type StorefrontMerchCollection = {
  id: string;
  name: string;
  detail: string;
  status: "Live" | "Draft" | "Scheduled";
  scheduledAt?: string;
  coverImage?: string;
  productSkus: string[];
  featured: boolean;
};
const defaultCollections: Collection[] = [
  { name: "Earrings", count: "42 pieces", image: "https://images.unsplash.com/photo-1635767798638-3e25273a8236?auto=format&fit=crop&w=900&q=85", section: "normal" },
  { name: "Necklaces", count: "28 pieces", image: "https://images.unsplash.com/photo-1617038220319-276d3cfab638?auto=format&fit=crop&w=900&q=85", section: "normal" },
  { name: "Bracelets", count: "18 pieces", image: "https://images.unsplash.com/photo-1611652022419-a9419f74343d?auto=format&fit=crop&w=900&q=85", section: "normal" },
  { name: "Rings", count: "24 pieces", image: "https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=900&q=85", section: "normal" },
];
const collectionImageFallbacks: Record<string, string> = Object.fromEntries(defaultCollections.map((collection) => [collection.name.toLowerCase(), collection.image]));
const collectionImageFallback = (name: string, index: number) =>
  collectionImageFallbacks[name.trim().toLowerCase()] || defaultCollections[index % defaultCollections.length].image;
const collectionCountKey = (name: string) =>
  name
    .replace(/\s*·\s*lx\s*$/i, "")
    .trim()
    .toLowerCase()
    .replace(/\b(luxury|luxurious|premium)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const collectionLink = (collection: Collection) =>
  isGenericLuxuryCategoryName(collection.name) && collection.section === "luxury"
    ? `${siteBasePath}/?section=luxury#shop`
    : `${siteBasePath}/?category=${encodeURIComponent(collection.name)}&section=${collection.section}#shop`;
const collectionIdentity = (collection: Pick<Collection, "name" | "section">) =>
  `${collection.name.trim().toLowerCase()}::${collection.section}`;
const collectionProductSkus = (value: unknown) =>
  Array.from(new Set(
    (Array.isArray(value) ? value : [])
      .map((sku) => String(sku || "").trim())
      .filter(Boolean),
  ));
const collectionScheduledTimestamp = (value: unknown) => {
  const timestamp = Date.parse(typeof value === "string" ? value : "");
  return Number.isFinite(timestamp) ? timestamp : null;
};
const parseStorefrontMerchCollections = (value: string | null): StorefrontMerchCollection[] => {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((record, index) => {
      if (!record || typeof record !== "object" || Array.isArray(record)) return [];
      const source = record as Record<string, unknown>;
      const id = String(source.id || `collection-${index}`).trim();
      const name = String(source.name || "").trim();
      const productSkus = collectionProductSkus(source.productSkus);
      const status: StorefrontMerchCollection["status"] = source.status === "Live" || source.status === "Scheduled" ? source.status : "Draft";
      const scheduledAt = typeof source.scheduledAt === "string" ? source.scheduledAt : undefined;
      const coverImage = typeof source.coverImage === "string" && source.coverImage.trim() ? source.coverImage : undefined;
      const scheduledTimestamp = collectionScheduledTimestamp(scheduledAt);
      const isPublished = status === "Live" || (status === "Scheduled" && scheduledTimestamp !== null && scheduledTimestamp <= Date.now());
      // Visibility is controlled by the collection's publishing status. A live
      // collection can be prepared before its product edit is populated, so it
      // must still have a customer-facing card. Scheduled records become live
      // on their saved publish timestamp without an admin-side data rewrite.
      if (!id || !name || !isPublished) return [];
      return [{
        id,
        name,
        detail: String(source.detail || "A considered Fanzzy edit.").trim() || "A considered Fanzzy edit.",
        status: "Live" as const,
        scheduledAt,
        coverImage,
        productSkus,
        featured: source.featured === true,
      }];
    }).sort((left, right) => Number(right.featured) - Number(left.featured) || left.name.localeCompare(right.name));
  } catch {
    return [];
  }
};
const nextScheduledCollectionPublicationAt = (value: string | null) => {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return null;
    const now = Date.now();
    return parsed.reduce<number | null>((next, record) => {
      if (!record || typeof record !== "object" || Array.isArray(record)) return next;
      const source = record as Record<string, unknown>;
      if (source.status !== "Scheduled") return next;
      const timestamp = collectionScheduledTimestamp(source.scheduledAt);
      if (timestamp === null || timestamp <= now) return next;
      return next === null || timestamp < next ? timestamp : next;
    }, null);
  } catch {
    return null;
  }
};
const formatCollectionPrice = (price: number) => new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
}).format(Math.max(0, Number(price) || 0));
const collectionPriceLabel = (price: number) =>
  Number.isFinite(Number(price)) && Number(price) > 0
    ? formatCollectionPrice(price)
    : "Price unavailable";

export default function CollectionsPage() {
  const [collections, setCollections] = useState(defaultCollections);
  const [productCounts, setProductCounts] = useState<Record<string, number> | null>(null);
  const [catalogProducts, setCatalogProducts] = useState<CatalogProduct[]>([]);
  const [merchCollections, setMerchCollections] = useState<StorefrontMerchCollection[]>([]);
  const [activeMerchCollectionId, setActiveMerchCollectionId] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<CatalogCategorySection | null>(null);

  useEffect(() => {
    let active = true;
    const syncCollections = async () => {
      const stored = browserLocalStorage.getItem("fanzzy-categories");
      // Counts should never delay downloading and displaying category images.
      void fetchCatalogProducts("general").then((result) => {
        if (active && result.data) {
          setProductCounts(countCatalogProductsByCategory(result.data));
          setCatalogProducts(result.data);
        }
      }).catch(() => undefined);
      let localCollections: Collection[] = [];
      if (stored) {
        try {
          const parsed = JSON.parse(stored) as Array<{ name?: string; pieces?: number; image?: string; section?: CatalogCategorySection }>;
          localCollections = parsed.filter((category) => category.name).map((category, index) => ({
            name: category.name!,
            count: `${category.pieces ?? 0} pieces`,
            image: category.image || collectionImageFallback(category.name!, index),
            section: category.section || "normal",
          }));
        } catch {
          browserLocalStorage.removeItem("fanzzy-categories");
        }
      }
      const [remote, shared] = await Promise.all([
        fetchCatalogCategories(),
        fetchStoreSetting("categoryCatalog"),
      ]);
      if (!active) return;
      let sharedCollections: Collection[] = [];
      if (shared.value) {
        try {
          const parsed = JSON.parse(shared.value) as Array<{ name?: string; pieces?: number; image?: string; section?: CatalogCategorySection }>;
          sharedCollections = parsed.filter((category) => category.name).map((category, index) => ({
            name: category.name!,
            count: `${category.pieces ?? 0} pieces`,
            image: category.image || collectionImageFallback(category.name!, index),
            section: category.section === "luxury" ? "luxury" : "normal",
          }));
        } catch {
          sharedCollections = [];
        }
      }
      if (!remote.error && remote.data?.length) {
        const knownCollections = [...sharedCollections, ...localCollections];
        const collectionByIdentity = new Map(knownCollections.map((collection) => [collectionIdentity(collection), collection]));
        const collectionByExactName = new Map<string, Collection | null>();
        knownCollections.forEach((collection) => {
          const key = collection.name.trim().toLowerCase();
          const previous = collectionByExactName.get(key);
          collectionByExactName.set(key, previous && previous.section !== collection.section ? null : collection);
        });
        const remoteCollections = remote.data.map((category, index) => ({
          name: category.name,
          count: `${category.pieces} pieces`,
          image: category.image || collectionImageFallback(category.name, index),
          section: collectionByIdentity.get(collectionIdentity({ name: category.name, section: category.section || "normal" }))?.section || collectionByExactName.get(category.name.trim().toLowerCase())?.section || category.section || "normal",
        }));
        const remoteIdentities = new Set(remoteCollections.map((collection) => collectionIdentity(collection)));
        setCollections(inferLegacyCategorySections([
          ...remoteCollections,
          ...knownCollections.filter((collection) => !remoteIdentities.has(collectionIdentity(collection))),
        ]));
        return;
      }
      if (sharedCollections.length || localCollections.length) setCollections(inferLegacyCategorySections([...sharedCollections, ...localCollections]));
    };
    void syncCollections();
    window.addEventListener("storage", syncCollections);
    window.addEventListener("fanzzy-categories-updated", syncCollections);
    window.addEventListener("fanzzy-products-updated", syncCollections);
    return () => {
      active = false;
      window.removeEventListener("storage", syncCollections);
      window.removeEventListener("fanzzy-categories-updated", syncCollections);
      window.removeEventListener("fanzzy-products-updated", syncCollections);
    };
  }, []);

  useEffect(() => {
    let active = true;
    let publishTimer: number | null = null;
    const syncMerchCollections = async () => {
      const remote = await fetchStoreSetting("collections");
      const stored = remote.value || browserLocalStorage.getItem("fanzzy-collections");
      if (active) setMerchCollections(parseStorefrontMerchCollections(stored));
      if (publishTimer !== null) window.clearTimeout(publishTimer);
      const nextPublishAt = nextScheduledCollectionPublicationAt(stored);
      if (nextPublishAt !== null)
        publishTimer = window.setTimeout(refresh, Math.max(50, nextPublishAt - Date.now() + 50));
    };
    void syncMerchCollections();
    const refresh = () => { void syncMerchCollections(); };
    const unsubscribe = subscribeToStoreSetting("collections", refresh);
    window.addEventListener("fanzzy-collections-updated", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      active = false;
      if (publishTimer !== null) window.clearTimeout(publishTimer);
      unsubscribe();
      window.removeEventListener("fanzzy-collections-updated", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  useEffect(() => {
    const syncActiveCollection = () => {
      const collectionId = new URLSearchParams(window.location.search).get("collection");
      setActiveMerchCollectionId(collectionId?.trim() || null);
    };
    syncActiveCollection();
    window.addEventListener("popstate", syncActiveCollection);
    return () => window.removeEventListener("popstate", syncActiveCollection);
  }, []);

  useEffect(() => {
    const syncActiveSection = () => {
      const hash = window.location.hash.slice(1);
      setActiveSection(hash === "luxury" || hash === "normal" ? hash : null);
    };
    syncActiveSection();
    window.addEventListener("hashchange", syncActiveSection);
    return () => window.removeEventListener("hashchange", syncActiveSection);
  }, []);

  const collectionGroups = (["normal", "luxury"] as CatalogCategorySection[]).map((section) => ({
    section,
    collections: collections.filter((collection) => collection.section === section),
  })).filter(({ section }) => !activeSection || section === activeSection);
  const catalogBySku = useMemo(
    () => new Map(catalogProducts.map((product) => [product.sku, product])),
    [catalogProducts],
  );
  const activeMerchCollection = merchCollections.find((collection) => collection.id === activeMerchCollectionId) || null;
  const activeMerchProducts = activeMerchCollection
    ? activeMerchCollection.productSkus.map((sku) => catalogBySku.get(sku)).filter((product): product is CatalogProduct => Boolean(product))
    : [];

  useEffect(() => {
    if (!activeMerchCollection) return;
    window.location.replace(`${siteBasePath}/?collection=${encodeURIComponent(activeMerchCollection.id)}#shop`);
  }, [activeMerchCollection]);

  return <main className="site-shell collections-page">
    <div className="announcement"><strong>Complimentary shipping on orders above ₹999</strong><a href={`${siteBasePath}/#shop`}>Explore now&nbsp; ↗</a></div>
    <header className="site-header">
      <a href={`${siteBasePath}/`} className="wordmark" aria-label="Fanzzy home"><img {...storefrontImageProps("/fanzzy-mark.png", "110px")} decoding="async" alt="Fanzzy" className="brand-logo" /><span className="navbar-brand-name">fanzzy</span></a>
      <nav className="desktop-nav" aria-label="Main navigation"><a href={`${siteBasePath}/#shop`}>Shop</a><a className="active-nav" href={`${siteBasePath}/collections`}>Collections</a><a href={`${siteBasePath}/#story`}>The journal</a><a href={`${siteBasePath}/#footer`}>About</a></nav>
      <div className="header-actions"><a className="admin-link" href={`${siteBasePath}/admin/`}>Admin</a><a href={`${siteBasePath}/#shop`}>Bag <span className="bag-count">(00)</span></a></div>
    </header>
    {activeMerchCollection ? (
      <section className="collection-detail-page">
        <section className="collection-detail-intro">
          <a className="text-link" href={`${siteBasePath}/collections`}>← All collections</a>
          <p className="eyebrow">{activeMerchCollection.featured ? "FEATURED COLLECTION" : "CURATED COLLECTION"}</p>
          <h1>{activeMerchCollection.name}</h1>
          <p>{activeMerchCollection.detail}</p>
          <span>{activeMerchCollection.productSkus.length} selected pieces</span>
        </section>
        <section className="collection-products" aria-label={`${activeMerchCollection.name} products`}>
          <div className="collection-products-heading"><p className="eyebrow">SHOP THE EDIT</p><h2>Selected <em>pieces.</em></h2></div>
          {activeMerchProducts.length ? <div className="collection-product-grid">{activeMerchProducts.map((product) => <a className="collection-product-card" href={`${siteBasePath}/?collection=${encodeURIComponent(activeMerchCollection.id)}&fanzzy-product=${encodeURIComponent(product.sku)}#shop`} key={product.sku}><div><img {...storefrontImageProps(product.image || collectionImageFallback(product.name, 0), "(max-width: 640px) 45vw, 24vw")} loading="lazy" decoding="async" alt={product.name} /></div><p className="eyebrow">{product.category}</p><h2>{product.name}</h2><span>{collectionPriceLabel(product.price)} <b>{Number(product.price) > 0 ? "Quick view & buy ↗" : "Price unavailable"}</b></span></a>)}</div> : <p className="collection-products-empty">No pieces have been added to this collection yet.</p>}
        </section>
      </section>
    ) : <>
      <section className="collections-intro"><p className="eyebrow">THE FANZZY COLLECTIONS</p><h1>Find your <em>signature.</em></h1><p>Explore the edits and categories that meet your mood.</p><a className="button button-dark" href={`${siteBasePath}/#shop`}>Shop the full edit <span>↗</span></a></section>
      {merchCollections.length > 0 && <section className="merch-collections" aria-label="Curated collections"><div className="merch-collections-heading"><div><p className="eyebrow">CURATED FOR YOU</p><h2>Explore our <em>edits.</em></h2></div><p>Browse collections chosen around a mood, moment, or occasion.</p></div><div className="merch-collection-grid">{merchCollections.map((collection, index) => {
        const coverProduct = catalogBySku.get(collection.productSkus[0]);
        return <a className="merch-collection-card" href={`${siteBasePath}/?collection=${encodeURIComponent(collection.id)}#shop`} key={collection.id}><img {...storefrontImageProps(collection.coverImage || coverProduct?.image || collectionImageFallback(collection.name, index), "(max-width: 640px) 92vw, 32vw")} loading={index < 3 ? "eager" : "lazy"} decoding="async" alt="" /><span className="merch-collection-overlay" /><span><small>{collection.featured ? "FEATURED COLLECTION" : "CURATED COLLECTION"}</small><strong>{collection.name}</strong><em>{collection.productSkus.length} pieces · Explore ↗</em></span></a>;
      })}</div></section>}
      <section className="collections-grid" aria-label="Shop by category"><div className="collection-group-heading"><div><p className="eyebrow">SHOP BY CATEGORY</p><h2>Find your <em>signature.</em></h2></div></div>{collectionGroups.map(({ section, collections: sectionCollections }) => sectionCollections.length ? <div className="collection-group" id={section} key={section}><div className="collection-group-heading"><h2>{section === "luxury" ? "Luxury Category" : "Everyday Collection"}</h2></div><div className="collection-group-grid">{sectionCollections.map((collection, index) => {
        const countKey = isGenericLuxuryCategoryName(collection.name) && collection.section === "luxury" ? "__luxury__" : collectionCountKey(collection.name);
        const count = productCounts ? productCounts[countKey] ?? productCounts[collection.name.trim().toLowerCase()] ?? 0 : null;
        return <a className={`category-card collection-card category-${index + 1}`} key={`${collection.section}-${collection.name}`} href={collectionLink(collection)}><img {...storefrontImageProps(offlineCategoryImage(collection, catalogProducts, collectionImageFallback(collection.name, index), process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && ["live-read-only", "production-snapshot"].includes(process.env.NEXT_PUBLIC_FANZZY_DATA_MODE || "")), "(max-width: 640px) 46vw, 24vw")} loading={index < 4 ? "eager" : "lazy"} decoding="async" alt={collection.name} /><span className="category-overlay" /><span className="category-info"><strong>{collection.name}</strong><small>{count !== null ? `${count} pieces` : collection.count}</small></span></a>;
      })}</div></div> : null)}</section>
    </>}
    <footer className="collections-footer"><a href={`${siteBasePath}/`} className="text-link">← Back to Fanzzy</a><span>Made with intention in India.</span></footer>
  </main>;
}
