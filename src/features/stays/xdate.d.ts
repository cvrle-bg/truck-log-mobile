/** The part of xdate (0.8.3, react-native-calendars' date library) the stays calendar uses: its names per language. */
declare module 'xdate' {
  interface XDateLocale {
    monthNames: string[];
    monthNamesShort: string[];
    dayNames: string[];
    dayNamesShort: string[];
    today?: string;
  }
  const XDate: { locales: Record<string, XDateLocale>; defaultLocale: string };
  export default XDate;
}
