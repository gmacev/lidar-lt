import type { SVGProps } from 'react';

/** Shared pin silhouette for saved markers and the temporary coordinate-search target. */
export function MarkerPin(props: SVGProps<SVGSVGElement>) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            width="100%"
            height="100%"
            aria-hidden="true"
            className="drop-shadow-[0_2px_4px_rgba(0,0,0,0.75)]"
            {...props}
        >
            <path
                d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"
                fill="#ef4444"
            />
            <circle cx="12" cy="9" r="3.5" fill="#ffffff" />
        </svg>
    );
}
