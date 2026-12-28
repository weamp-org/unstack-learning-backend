import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export const MAX_SUBJECT_WISH_LENGTH = 80;

export class CreateSubjectWishDto {
  /** Subject the learner wants help with that isn't in the catalog yet.
   * @example 'Further Mathematics'
   */
  @ApiProperty({ example: 'Further Mathematics', maxLength: 80 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_SUBJECT_WISH_LENGTH)
  name: string;
}
