// wrangler.jsonc bundles .csv files as text (a "Text" module rule).
declare module "*.csv" {
	const text: string;
	export default text;
}
