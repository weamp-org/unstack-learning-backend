import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';

export const MAX_BIO_LENGTH = 300;

export class UpdateProfileDto {
  /** Short intro learners see once you accept their request. Send an empty
   * string to clear it.
   * @example 'I teach calculus and physics, and I like to start from what you already know.'
   */
  @ApiProperty({
    example:
      'I teach calculus and physics, and I like to start from what you already know.',
    maxLength: MAX_BIO_LENGTH,
  })
  @IsString()
  @MaxLength(MAX_BIO_LENGTH)
  bio: string;
}
