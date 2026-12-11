"use client";

import {
  memo,
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

export type StorefrontProductCardProduct = {
  id: string;
  name: string;
  category: string;
  stock: number;
  image: string;
  hoverImage: string;
  tone: string;
  tag?: string;
  vendorId?: string;
  vendorName?: string;
  vendorSlug?: string;
  imageAdjustments?: { zoom: number; x: number; y: number; rotate: number };
  variants?: {
    name: string;
    image: string;
    adjustments?: { zoom: number; x: number; y: number; rotate: number };
  }[];
};

type StorefrontProductCardProps = {
  product: StorefrontProductCardProduct;
  wished: boolean;
  cartQuantity: number;
  isLuxury?: boolean;
  isOutOfStock: boolean;
  showVariantPreview: boolean;
  discountPercent: number;
  promotionBadge?: { id: string; label: string };
  priceLabel: string;
  comparePriceLabel: string;
  couponName: string;
  imageStyle: (value?: StorefrontProductCardProduct["imageAdjustments"]) => CSSProperties;
  onWishlist: () => void;
  onAdd: () => void;
  onDecrease: () => void;
  onIncrease: () => void;
  onQuickView: () => void;
  onImageZoom: () => void;
};

export const StorefrontProductCard = memo(
  function StorefrontProductCard({
    product,
    wished,
    cartQuantity,
    isLuxury,
    isOutOfStock,
    showVariantPreview,
    discountPercent,
    promotionBadge,
    priceLabel,
    comparePriceLabel,
    couponName,
    imageStyle,
    onWishlist,
    onAdd,
    onDecrease,
    onIncrease,
    onQuickView,
    onImageZoom,
  }: StorefrontProductCardProps) {
    const [touchImageRevealed, setTouchImageRevealed] = useState(false);
    const suppressNextImageClick = useRef(false);
    const handleImageSurfacePointerDown = useCallback(
      (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== "touch") return;
        event.currentTarget.setPointerCapture(event.pointerId);
        suppressNextImageClick.current = true;
        setTouchImageRevealed(true);
      },
      [],
    );
    const handleImageSurfacePointerEnd = useCallback(
      (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== "touch") return;
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId);
        setTouchImageRevealed(false);
      },
      [],
    );
    const handleImageSurfaceClick = useCallback(() => {
      if (suppressNextImageClick.current) {
        suppressNextImageClick.current = false;
        return;
      }
      onImageZoom();
    }, [onImageZoom]);
    return (
      <article
        className={`product-card${isLuxury ? " luxury-product-card" : ""}`}
      >
        <div
          className="product-media"
          style={{ backgroundColor: product.tone }}
        >
          <div
            className={`product-image-surface ${touchImageRevealed ? "is-touch-revealed" : ""}`}
            onPointerDown={handleImageSurfacePointerDown}
            onPointerUp={handleImageSurfacePointerEnd}
            onPointerCancel={handleImageSurfacePointerEnd}
            onClick={handleImageSurfaceClick}
          >
            <img
              className={`product-image product-image-zoom primary-image ${isOutOfStock ? "stock-out-image" : ""}`}
              loading="lazy"
              decoding="async"
              src={product.image}
              alt={product.name}
              style={imageStyle(product.imageAdjustments)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") onImageZoom();
              }}
              role="button"
              tabIndex={0}
              title="Click to zoom"
            />
            <img
              className={`product-image product-image-zoom hover-image ${isOutOfStock ? "stock-out-image" : ""}`}
              loading="lazy"
              decoding="async"
              fetchPriority="low"
              src={product.hoverImage}
              alt=""
              aria-hidden="true"
            />
          </div>
          <span className="product-discount-badge">{discountPercent}% off</span>
          {isLuxury && (
            <span className="luxury-product-label">Premium edit</span>
          )}
          {product.tag && (
            <span className="product-tag with-discount">{product.tag}</span>
          )}
          {promotionBadge && (
            <span className="promotion-badge" key={promotionBadge.id}>
              {promotionBadge.label}
            </span>
          )}
          {product.stock === 1 && (
            <span
              className={`low-stock-badge ${product.tag ? "with-tag" : ""} with-discount`}
            >
              Only 1 available
            </span>
          )}
          {isOutOfStock && <span className="stock-out-overlay">Sold out</span>}
          <button
            className={`wishlist-button ${wished ? "is-wished" : ""}`}
            onClick={onWishlist}
            aria-label={
              wished
                ? `Remove ${product.name} from wishlist`
                : `Add ${product.name} to wishlist`
            }
          >
            {wished ? "♥" : "♡"}
          </button>
          <button className="quick-view" onClick={onQuickView}>
            Quick view <span>↗</span>
          </button>
        </div>
        <div className="product-meta">
          <div>
            <p className="eyebrow">{product.category}</p>
            <h3>{product.name}</h3>
            {product.vendorId && product.vendorName && (
              <a
                className="product-sold-by"
                href={
                  product.vendorSlug
                    ? `/vendors/store/?slug=${encodeURIComponent(product.vendorSlug)}`
                    : "/vendors"
                }
              >
                {product.vendorName}’S PRODUCT
              </a>
            )}
          </div>
          {cartQuantity > 0 ? (
            <div className="product-cart-control is-added">
              <button
                type="button"
                onClick={onDecrease}
                aria-label={`Decrease ${product.name} quantity`}
              >
                −
              </button>
              <span>{cartQuantity}</span>
              <button
                type="button"
                onClick={onIncrease}
                aria-label={`Increase ${product.name} quantity`}
              >
                +
              </button>
            </div>
          ) : (
            <button
              className="add-to-cart-button"
              type="button"
              onClick={onAdd}
              disabled={isOutOfStock}
              aria-label={
                isOutOfStock
                  ? `${product.name} is sold out`
                  : `Add ${product.name} to cart`
              }
            >
              Add to cart
            </button>
          )}
        </div>
        {showVariantPreview && product.variants?.length ? (
          <button
            className="product-variants-preview"
            onClick={onQuickView}
            aria-label={`View ${product.name} variants`}
          >
            <span>
              {product.variants.length} colour / model option
              {product.variants.length === 1 ? "" : "s"}
            </span>
            <span className="product-variant-thumbs">
              {product.variants.slice(0, 4).map((variant) => (
                <img
                  loading="lazy"
                  decoding="async"
                  fetchPriority="low"
                  key={`${product.id}-${variant.name}`}
                  src={variant.image || product.image}
                  alt={variant.name}
                  style={imageStyle(variant.adjustments)}
                />
              ))}
            </span>
            <b>View ↗</b>
          </button>
        ) : null}
        <div className="price-row">
          <span>{priceLabel}</span>
          <del>{comparePriceLabel}</del>
        </div>
        {couponName && <p className="coupon-success">{couponName} · Applied at checkout</p>}
      </article>
    );
  },
  (previous, next) =>
    previous.product === next.product &&
    previous.wished === next.wished &&
    previous.promotionBadge?.id === next.promotionBadge?.id &&
    previous.promotionBadge?.label === next.promotionBadge?.label &&
    previous.priceLabel === next.priceLabel &&
    previous.comparePriceLabel === next.comparePriceLabel &&
    previous.couponName === next.couponName &&
    previous.discountPercent === next.discountPercent &&
    previous.isLuxury === next.isLuxury &&
    previous.cartQuantity === next.cartQuantity &&
    previous.isOutOfStock === next.isOutOfStock &&
    previous.showVariantPreview === next.showVariantPreview,
);
