import { ApiProperty } from '@nestjs/swagger';
import {
  IsDateString,
  IsOptional,
  IsUrl,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class UpdateHelpSessionDto {
  /** Replacement meeting link. Any platform works (Zoom, Meet, etc).
   * Send null to clear the link; omit to leave it unchanged.
   * @example 'https://zoom.us/j/123456789'
   */
  @ApiProperty({
    required: false,
    nullable: true,
    example: 'https://zoom.us/j/123456789',
  })
  @ValidateIf((_o, value) => value !== null && value !== undefined)
  @IsUrl({ require_protocol: true })
  @MaxLength(2048)
  @IsOptional()
  sessionUrl?: string | null;

  /** Replacement session time (ISO datetime). Send null to clear the time;
   * omit to leave it unchanged.
   * @example '2026-10-25T14:00:00.000Z'
   */
  @ApiProperty({
    required: false,
    nullable: true,
    example: '2026-10-25T14:00:00.000Z',
  })
  @ValidateIf((_o, value) => value !== null && value !== undefined)
  @IsDateString()
  @IsOptional()
  scheduledAt?: string | null;
}
