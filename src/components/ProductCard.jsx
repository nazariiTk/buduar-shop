import { Link } from 'react-router-dom';
import ProductImage from './ProductImage';
import { formatPrice, getActiveDiscountPercent, getDiscountedPrice } from '../utils/format';

export default function ProductCard({ product }) {
  const productUrl = `/product/${product.slug || product.id}`;
  const activeDiscount = getActiveDiscountPercent(product);
  const finalPrice = getDiscountedPrice(product.price, activeDiscount);
  const brandName = product.brands?.name || product.brand_name || '';

  return (
    <Link
      to={productUrl}
      className="group bg-surface rounded-sm overflow-hidden border border-border/30 hover:border-primary/60 transition-all duration-500 flex flex-col focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <div className="relative">
        <ProductImage
          src={product.main_photo_url || product.image}
          alt={product.name}
          className="border-0 border-b border-border/30"
          imgClassName="group-hover:scale-105"
        />
        {activeDiscount > 0 && (
          <span className="absolute top-3 left-3 bg-primary text-on-primary text-xs font-serif font-semibold tracking-wider px-2.5 py-1 shadow-sm">
            -{activeDiscount}%
          </span>
        )}
      </div>

      <div className="p-3.5 sm:p-4 flex flex-col flex-grow">
        {brandName && (
          <p className="text-[11px] sm:text-xs font-serif uppercase tracking-[0.16em] text-text-light truncate mb-1">
            {brandName}
          </p>
        )}

        <h3 className="text-base sm:text-lg font-serif text-text group-hover:text-primary transition-colors leading-snug line-clamp-2 mb-3">
          {product.name}
        </h3>

        <div className="mt-auto pt-2 border-t border-border/20 flex items-baseline gap-2.5 flex-wrap">
          <span
            className={`font-serif text-base sm:text-lg font-semibold whitespace-nowrap ${
              activeDiscount > 0 ? 'text-primary' : 'text-text'
            }`}
          >
            {formatPrice(finalPrice)}
          </span>
          {activeDiscount > 0 && (
            <span className="font-serif text-xs sm:text-sm text-text-light line-through whitespace-nowrap">
              {formatPrice(product.price)}
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
