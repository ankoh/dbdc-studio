// The brand of DBDC Studio. DashQL resolves one of several flavors at runtime (config/flavors.ts there), DBDC Studio
// is the Database.com flavor only: the document carries data-flavor="dbcom" from its html, the theme of the flavor is
// @akohn/dashql-react/styles/flavors/dbcom.css.
import * as React from 'react';
import symbols from '@akohn/dashql-svg-symbols';
import { BrandContext, type Brand, type BrandLogo as BrandLogoInfo } from '@akohn/dashql-react/brand/brand';

export interface AppBrand {
    /// The id of the flavor of the theme, `data-flavor` of the document
    id: 'dbcom';
    /// The name of the app
    displayName: string;
    /// The logo of the app
    logo: BrandLogoInfo;
}

export const APP_BRAND: AppBrand = {
    id: 'dbcom',
    displayName: 'Database.com Studio',
    logo: { symbol: 'dbcom_wordmark', aspectRatio: 6135 / 714, wordmark: true },
};

const BRAND: Brand = { id: APP_BRAND.id, logo: APP_BRAND.logo };

/// Provides the brand to the components of @akohn/dashql-react
export function BrandProvider(props: { children: React.ReactNode }): React.ReactElement {
    return <BrandContext.Provider value={BRAND}>{props.children}</BrandContext.Provider>;
}

/// The logo of the app, sized by either its height or its width
export function BrandLogo(props: { height?: number; width?: number; ariaHidden?: boolean }): React.ReactElement {
    const logo = APP_BRAND.logo;
    const height = props.height ?? (props.width ?? 0) / logo.aspectRatio;
    const width = props.width ?? height * logo.aspectRatio;
    return (
        <svg width={`${width}px`} height={`${height}px`} aria-hidden={props.ariaHidden}>
            <use xlinkHref={`${symbols}#${logo.symbol}`} />
        </svg>
    );
}
