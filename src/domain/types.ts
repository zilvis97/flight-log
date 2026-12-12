export type FlightStatus = 'flown' | 'upcoming' | 'cancelled'
export type SeatType = 'window' | 'middle' | 'aisle'
export type CabinClass = 'economy' | 'premium_economy' | 'business' | 'first' | 'private'
export type FlightReason = 'leisure' | 'business' | 'crew' | 'other'
export type FlightSource = 'manual' | 'csv_import' | 'email' | 'calendar' | 'api_lookup'

/** What a user (or importer) provides. Everything derivable is computed by deriveFlight(). */
export interface FlightInput {
  status: FlightStatus
  flightNumber: string | null
  airlineId: string | null
  originId: string // airport ICAO (or custom id)
  destinationId: string
  departureDateLocal: string // yyyy-mm-dd at origin, canonical flight date
  departureTimeLocal: string | null // HH:mm, null = unknown (never 00:00 for unknown)
  arrivalTimeLocal: string | null
  /** Optional explicit arrival date; otherwise derived. */
  arrivalDateLocal?: string | null
  /** Entered/imported duration; used only when it can't be derived from both times. */
  durationMinutes: number | null
  aircraftType: string | null // ICAO type, e.g. B789
  aircraftName: string | null // e.g. "Boeing 787-9" (kept for lossless export)
  registration: string | null
  seatNumber: string | null
  seatType: SeatType | null
  cabinClass: CabinClass | null
  reason: FlightReason | null
  bookingReference: string | null
  note: string | null
  source: FlightSource
  sourceDetail: string | null
}

export interface Flight extends Omit<FlightInput, 'arrivalDateLocal'> {
  id: string
  userId: string
  arrivalDateLocal: string | null
  departureUtc: string | null // ISO instant
  arrivalUtc: string | null
  importBatchId: string | null
  createdAt: string
  updatedAt: string
}

export interface Airport {
  icao: string
  iata: string | null
  name: string
  city: string
  country: string // ISO-3166 alpha-2
  lat: number
  lon: number
  tz: string // IANA
  custom?: boolean
}

export interface AirportAlias {
  code: string
  codeType: 'iata' | 'icao'
  targetIcao: string
  validFrom?: string
  validTo?: string
  note?: string
}

export interface Airline {
  id: string
  icao: string | null
  iata: string | null
  name: string
  country: string
  activeFrom: string | null
  activeTo: string | null
  verified: boolean
  custom?: boolean
}

export const USER_ID = 'me'
