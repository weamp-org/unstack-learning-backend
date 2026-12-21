import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CreateMessageDto {
  /** Message text for the request thread.
   * @example 'Can you share the working you have so far?'
   */
  @ApiProperty({ example: 'Can you share the working you have so far?' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  body: string;
}
