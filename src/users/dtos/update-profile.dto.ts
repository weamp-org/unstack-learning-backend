import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export const MAX_BIO_LENGTH = 300;
export const MAX_SCHOOL_LENGTH = 100;

export class UpdateProfileDto {
  /** Short intro learners see once you accept their request. Send an empty
   * string to clear it. Only shown for teachers.
   * @example 'I teach calculus and physics, and I like to start from what you already know.'
   */
  @ApiProperty({
    example:
      'I teach calculus and physics, and I like to start from what you already know.',
    maxLength: MAX_BIO_LENGTH,
    required: false,
  })
  @IsString()
  @MaxLength(MAX_BIO_LENGTH)
  @IsOptional()
  bio?: string;

  /** Optional school name. Shown only to the teacher assigned to your request
   * and to admins. Send an empty string to clear it.
   * @example 'Achimota School'
   */
  @ApiProperty({
    example: 'Achimota School',
    maxLength: MAX_SCHOOL_LENGTH,
    required: false,
  })
  @IsString()
  @MaxLength(MAX_SCHOOL_LENGTH)
  @IsOptional()
  school?: string;
}
