import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, ValidateNested } from 'class-validator';

import { CreateAvailabilityDto } from './create-availability.dto.js';

export class SetAvailabilityDto {
  /** Complete replacement set of weekly availability windows. May be empty
   * to clear the schedule.
   */
  @ApiProperty({ type: [CreateAvailabilityDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreateAvailabilityDto)
  windows: CreateAvailabilityDto[];
}
