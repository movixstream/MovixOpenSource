/** Personne sans photo : deux initiales, comme sur les télés. */
export const personInitials = (name: string): string =>
  name.trim().split(/\s+/).slice(0, 2).map((word) => word.charAt(0).toUpperCase()).join('');
