import sr from '../sr.json';
import { setLocale, t } from '../t';

/** Every UI key the cabin (trip tab) uses, with the Serbian the web app already has or the owner will read. */
const CABIN_KEYS: Record<string, string> = {
  Vehicle: 'Vozilo',
  Trailer: 'Prikolica',
  'Next status': 'Sledeći status',
  'Complete trip': 'Završi turu',
  Complete: 'Završi',
  Cancel: 'Otkaži',
  CMR: 'CMR',
  'CMR uploaded.': 'CMR je otpremljen.',
  'Not attached': 'Nije priložen',
  'You attach the signed CMR when completing.': 'Potpisani CMR prilažeš pri završetku.',
  'Take a photo': 'Slikaj',
  'Choose from library': 'Izaberi iz galerije',
  'Choose a PDF': 'Izaberi PDF',
  'Camera access is off. Allow it in Settings to photograph the CMR.': 'Pristup kameri je isključen. Dozvolite ga u podešavanjima da biste slikali CMR.',
  'Call dispatcher': 'Pozovi dispečera',
  'Trip details': 'Detalji ture',
  'Waiting for an answer: :count': 'Čeka odgovor: :count',
  'No trips to drive.': 'Nema tura za vožnju.',
  'Entered the EU': 'Ušao u EU',
  'Exited the EU': 'Izašao iz EU',
  Navigate: 'Navigacija',
  Pickup: 'Utovar',
  Dropoff: 'Istovar',
  Waypoint: 'Međustanica',
  Cargo: 'Teret',
  Customs: 'Carina',
  Packages: 'Pakovanje',
  'Description of goods': 'Opis robe',
  'Gross weight': 'Bruto težina',
  Volume: 'Zapremina',
  'Export customs': 'Izvozna carina',
  'Import customs': 'Uvozna carina',
  'Border crossing': 'Granični prelaz',
  Instructions: 'Instrukcije',
  'Trip completed.': 'Tura je završena.',
  'Try again': 'Pokušajte ponovo',
};

describe('cabin Serbian strings', () => {
  it.each(Object.entries(CABIN_KEYS))('translates „%s”', (key, serbian) => {
    expect(sr).toHaveProperty([key], serbian);
    setLocale('sr');
    expect(t(key)).toBe(serbian);
  });

  it('keeps placeholders in the strings that take them', () => {
    expect(sr['Mark :reference (:route) as completed?']).toBe('Označiti :reference (:route) kao završenu?');
    expect(sr['~:km km']).toBe('~:km km');
    expect(sr[':weight kg']).toContain(':weight');
    expect(sr[':volume m³']).toContain(':volume');
  });
});

/** Every UI key the planned trips use. */
const PLANNED_KEYS: Record<string, string> = {
  Accepted: 'Prihvaćeno',
  'Awaiting your answer': 'Čeka vaš odgovor',
  'Back to the drive': 'Nazad na vožnju',
  Stops: 'Stanice',
  Appointment: 'Termin',
  Start: 'Pokreni',
  Accept: 'Prihvati',
  Decline: 'Odbij',
  'Decline this trip?': 'Odbiti ovu turu?',
  'The owner will be told and the trip goes back to them. This cannot be undone.': 'Vlasnik će biti obavešten i tura se vraća njemu. Ovo se ne može opozvati.',
  Reason: 'Razlog',
  Send: 'Pošalji',
  'Trip accepted.': 'Tura prihvaćena.',
  'Trip declined. The owner has been told.': 'Tura odbijena. Vlasnik je obavešten.',
};

describe('planned trips Serbian strings', () => {
  it.each(Object.entries(PLANNED_KEYS))('translates „%s”', (key, serbian) => {
    expect(sr).toHaveProperty([key], serbian);
    setLocale('sr');
    expect(t(key)).toBe(serbian);
  });
});
