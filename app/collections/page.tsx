"use client";
import { browserLocalStorage } from "../../lib/browser-storage";


import { useEffect, useState } from "react";
import { countCatalogProductsByCategory, fetchCatalogCategories, fetchCatalogProducts, fetchStoreSetting, inferLegacyCategorySections, type CatalogCategorySection } from "../../lib/supabase/catalog";
import { isGenericLuxuryCategoryName } from "../../lib/catalog-categories";
import { storefrontImageProps } from "../../lib/storefront-images";
import "../globals.css";

const siteBasePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

type Collection = { name: string; count: string; image: string; section: CatalogCategorySection };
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

export default function CollectionsPage() {
  const [collections, setCollections] = useState(defaultCollections);
  const [productCounts, setProductCounts] = useState<Record<string, number> | null>(null);
  const [activeSection, setActiveSection] = useState<CatalogCategorySection | null>(null);

  useEffect(() => {
    let active = true;
    const syncCollections = async () => {
      const stored = browserLocalStorage.getItem("fanzzy-categories");
      // Counts should never delay downloading and displaying category images.
      void fetchCatalogProducts("general").then((result) => {
        if (active && result.data) setProductCounts(countCatalogProductsByCategory(result.data));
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
    return () => {
      active = false;
      window.removeEventListener("storage", syncCollections);
      window.removeEventListener("fanzzy-categories-updated", syncCollections);
    };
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

  return <main className="site-shell collections-page">
    <div className="announcement"><strong>Complimentary shipping on orders above ₹999</strong><a href={`${siteBasePath}/#shop`}>Explore now&nbsp; ↗</a></div>
    <header className="site-header">
      <a href={`${siteBasePath}/`} className="wordmark" aria-label="Fanzzy home"><img {...storefrontImageProps("/fanzzy-mark.png", "110px")} decoding="async" alt="Fanzzy" className="brand-logo" /><span className="navbar-brand-name">fanzzy</span></a>
      <nav className="desktop-nav" aria-label="Main navigation"><a href={`${siteBasePath}/#shop`}>Shop</a><a className="active-nav" href={`${siteBasePath}/collections`}>Collections</a><a href={`${siteBasePath}/#story`}>The journal</a><a href={`${siteBasePath}/#footer`}>About</a></nav>
      <div className="header-actions"><a className="admin-link" href={`${siteBasePath}/admin/`}>Admin</a><a href={`${siteBasePath}/#shop`}>Bag <span className="bag-count">(00)</span></a></div>
    </header>
    <section className="collections-intro"><p className="eyebrow">THE FANZZY COLLECTIONS</p><h1>Find your <em>signature.</em></h1><p>Explore every category and find the pieces that meet your mood.</p><a className="button button-dark" href={`${siteBasePath}/#shop`}>Shop the full edit <span>↗</span></a></section>
    <section className="collections-grid" aria-label="Fanzzy collections">{collectionGroups.map(({ section, collections: sectionCollections }) => sectionCollections.length ? <div className="collection-group" id={section} key={section}><div className="collection-group-heading"><h2>{section === "luxury" ? "Luxury Category" : "Everyday Collection"}</h2></div><div className="collection-group-grid">{sectionCollections.map((collection, index) => {
      const countKey = isGenericLuxuryCategoryName(collection.name) && collection.section === "luxury" ? "__luxury__" : collectionCountKey(collection.name);
      const count = productCounts ? productCounts[countKey] ?? productCounts[collection.name.trim().toLowerCase()] ?? 0 : null;
      return <a className={`category-card collection-card category-${index + 1}`} key={`${collection.section}-${collection.name}`} href={collectionLink(collection)}><img {...storefrontImageProps(collection.image || collectionImageFallback(collection.name, index), "(max-width: 640px) 46vw, 24vw")} loading={index < 4 ? "eager" : "lazy"} decoding="async" alt={collection.name} /><span className="category-overlay" /><span className="category-info"><strong>{collection.name}</strong><small>{count !== null ? `${count} pieces` : collection.count}</small></span></a>;
    })}</div></div> : null)}</section>
    <footer className="collections-footer"><a href={`${siteBasePath}/`} className="text-link">← Back to Fanzzy</a><span>Made with intention in India.</span></footer>
  </main>;
}
