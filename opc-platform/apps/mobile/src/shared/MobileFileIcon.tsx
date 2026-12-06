import { getFileIcon, getFileIconForPath } from '@opc/shared/fileIcons';

interface MobileFileIconProps {
  fileName?: string;
  extension?: string;
  className?: string;
}

/**
 * Renders the exact same color-coded SVG file icon as Desktop Buddy (`@opc/shared/fileIcons`).
 */
export function MobileFileIcon({
  fileName,
  extension,
  className = 'size-4',
}: MobileFileIconProps) {
  const name = fileName?.trim() ?? '';
  const svg = name
    ? extension
      ? getFileIcon(extension, name)
      : getFileIconForPath(name)
    : getFileIcon(extension);

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden [&_svg]:size-full ${className}`}
      dangerouslySetInnerHTML={{ __html: svg }}
      aria-hidden="true"
    />
  );
}
