const ROW_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function buildRowLabel(rowIndex) {
  if (rowIndex < 26) return ROW_LETTERS[rowIndex];
  const first = ROW_LETTERS[Math.floor(rowIndex / 26) - 1];
  const second = ROW_LETTERS[rowIndex % 26];
  return `${first}${second}`;
}

/**
 * Generates deterministic numbered seats (e.g. A1..A10, B1..B10) for a concert.
 */
export function generateSeatSpecs(concertId, totalCapacity, basePriceCents, seatsPerRow = 10) {
  const seats = [];
  for (let i = 0; i < totalCapacity; i++) {
    const rowIdx = Math.floor(i / seatsPerRow);
    const seatNumber = (i % seatsPerRow) + 1;
    const rowLabel = buildRowLabel(rowIdx);
    const seatCode = `${rowLabel}${seatNumber}`;
    // Front 2 rows carry a slight premium when capacity > 20, or uniform base price
    const tierBonus = totalCapacity >= 20 && rowIdx === 0 ? Math.round(basePriceCents * 0.2) : 0;
    seats.push({
      concertId,
      rowLabel,
      seatNumber,
      seatCode,
      priceCents: basePriceCents + tierBonus,
    });
  }
  return seats;
}
