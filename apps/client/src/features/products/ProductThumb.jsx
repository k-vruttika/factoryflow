import { Cookie, Droplets, Package } from 'lucide-react';
import { cn } from '../../lib/cn.js';
import { useGetProductImageQuery } from '../../store/factoryApi.js';

export const TYPE_ICONS = { liquid: Droplets, solid: Cookie, powder: Package };

/** The product image (fetched with the access token), or the type icon while loading or when none. */
export function ProductThumb({ product, size = 'sm', previewUrl, className }) {
  const image = product?.image;
  const { data: url } = useGetProductImageQuery(
    { productId: product?.id, imageId: image?.id },
    { skip: !image || Boolean(previewUrl) },
  );
  const src = previewUrl ?? (image ? url : null);
  const Icon = TYPE_ICONS[product?.type] ?? Package;
  const box = size === 'lg' ? 'h-40 w-40' : 'h-10 w-10';
  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded border bg-surface2',
        box,
        className,
      )}
    >
      {src ? (
        <img
          src={src}
          alt={product?.name ? `${product.name} product image` : 'Product image'}
          className="h-full w-full object-cover"
        />
      ) : (
        <Icon
          className={cn('text-muted', size === 'lg' ? 'h-10 w-10' : 'h-5 w-5')}
          aria-hidden="true"
        />
      )}
    </div>
  );
}
